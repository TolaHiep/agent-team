import {localUrl} from './public-http.mjs';
import {chromium} from 'playwright';

// Isolated world keeps site scripts from replacing DOM getters or byte counters.
async function readHtml(ctx,page,frame,href) {
  const session = await ctx.newCDPSession(frame).catch(()=>ctx.newCDPSession(page));
  const {frameTree} = await session.send('Page.getFrameTree');
  const target = [frameTree,...(frameTree.childFrames ?? [])].find(item=>item.frame.url===href);
  if (!target) throw new Error();
  const {executionContextId} = await session.send('Page.createIsolatedWorld',{frameId:target.frame.id});
  const {result} = await session.send('Runtime.evaluate',{
    contextId:executionContextId,returnByValue:true,
    expression:`(() => {
      const html = document.documentElement.outerHTML;
      return html.length <= 2**21 && new TextEncoder().encode(html).length <= 2**21 ? html : null;
    })()`
  });
  return result.value;
}

// A fresh context per document. Only the Node loader can supply remote bytes.
// The sandboxed frame cannot navigate the parent, open windows or start downloads.
export async function renderPage(response, load, timeoutMs) {
  let server;
  const controller=new AbortController();
  let closed = false, partial = false, chain = Promise.resolve(), scheduled = 0;
  const expire = setTimeout(()=>{
    closed=true;
    controller.abort(new Error('timeout'));
    void server?.kill().catch(()=>{});
  }, timeoutMs);
  const {url,body} = response;
  try {
    server=await chromium.launchServer({chromiumSandbox:true,timeout:timeoutMs,args:['--disable-background-networking',
      '--disable-quic','--host-resolver-rules=MAP * ~NOTFOUND','--proxy-server=http://unreachable.invalid:9',
      '--proxy-bypass-list=<-loopback>','--force-webrtc-ip-handling-policy=disable_non_proxied_udp']});
    if (closed) throw new Error();
    const browser=await chromium.connect(server.wsEndpoint(),{timeout:timeoutMs});
    const ctx=await browser.newContext({offline:true,serviceWorkers:'block',acceptDownloads:false});
    const page = await ctx.newPage();
    await ctx.routeWebSocket('**/*', socket=>{ partial=true; socket.close(); });
    // These APIs can use transports outside request interception. Disable in every
    // document before site code, with workers and child documents denied by CSP.
    await ctx.addInitScript(()=>{
      for (const name of ['RTCPeerConnection','webkitRTCPeerConnection','WebTransport','WebSocket']) {
        Object.defineProperty(globalThis,name,{value:undefined,configurable:false,writable:false});
      }
    });
    const policy = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' "+url.origin+
      "; style-src 'unsafe-inline' "+url.origin+"; connect-src "+url.origin+
      "; worker-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'";
    page.on('console', msg=>{ if (msg.type()==='error') partial=true; });
    page.on('pageerror', ()=>{partial=true;});
    let documentServed=false;
    await ctx.route('**/*', async route=>{
      const req=route.request();
      try {
        if (!documentServed && req.isNavigationRequest() && req.url()===url.href && req.frame().parentFrame()===page.mainFrame()) {
          documentServed=true;
          return await route.fulfill({body,contentType:'text/html; charset=utf-8',headers:{
            'content-security-policy':policy,'x-dns-prefetch-control':'off','referrer-policy':'no-referrer'
          }});
        }
        const target=localUrl(req.url(),url);
        if (closed || !target || req.method()!=='GET' || req.isNavigationRequest() || scheduled>=100 ||
            !['script','stylesheet','xhr','fetch'].includes(req.resourceType())) {
          partial=true;
          return await route.abort();
        }
        scheduled++;
        const resource=chain.then(()=>closed ? null : load(target,controller.signal));
        chain=resource.catch(()=>null);
        const result=await resource;
        if (closed || !result || result.status!==200 || result.url.href!==target.href) {
          partial=true;
          return await route.abort();
        }
        return await route.fulfill({body:result.body,contentType:result.headers['content-type'] || 'text/plain',
          headers:{'access-control-allow-origin':'*','x-content-type-options':'nosniff'}});
      } catch { partial=true; await route.abort().catch(()=>{}); }
    });
    // Set sandbox before attaching the iframe. Only a trusted wrapper runs on top.
    const [frame] = await Promise.all([page.waitForEvent('framenavigated',{predicate:frame=>frame.url()===url.href,timeout:timeoutMs}),page.evaluate(href=>{
      const frame=document.createElement('iframe');
      frame.sandbox='allow-scripts';
      frame.src=href;
      document.body.append(frame);
    },url.href)]);
    await frame.waitForLoadState('load',{timeout:timeoutMs});
    await frame.waitForLoadState('networkidle',{timeout:timeoutMs});
    const html=await readHtml(ctx,page,frame,url.href);
    if (html===null) return {html:null,partial:true,reason:'render-size'};
    if (!documentServed || frame.url()!==url.href || typeof html!=='string' || Buffer.byteLength(html)>2**21) throw new Error();
    return {html,partial};
  } catch {
    return {html:null,partial:true};
  } finally {
    closed=true;
    controller.abort();
    clearTimeout(expire);
    await server?.kill().catch(()=>{});
  }
}
