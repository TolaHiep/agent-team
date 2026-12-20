import { Resolver } from 'node:dns/promises';
import { isIP, BlockList } from 'node:net';
import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';

export const networkLimits = {timeoutMs:15000, bytes:2**21};
const blocked = new BlockList();
for (const subnet of [
  '0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16','172.16.0.0/12',
  '192.0.0.0/24','192.0.2.0/24','192.88.99.0/24','192.168.0.0/16','198.18.0.0/15',
  '198.51.100.0/24','203.0.113.0/24','224.0.0.0/3','2001::/23','2001:db8::/32','2002::/16','3fff::/20',
]) {
  const [ip, prefix] = subnet.split('/');
  blocked.addSubnet(ip, Number(prefix), isIP(ip) === 4 ? 'ipv4' : 'ipv6');
}
const globalV6 = new BlockList();
globalV6.addSubnet('2000::',3,'ipv6');

function isPublic(ip) {
  if (isIP(ip) === 4) return !blocked.check(ip);
  return isIP(ip) === 6 && !ip.includes('%') && globalV6.check(ip,'ipv6') && !blocked.check(ip,'ipv6');
}

export function localUrl(value, base) {
  if (!value || !URL.canParse(value, base)) return null;
  const url = new URL(value, base);
  url.hash = '';
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
    || url.href.length > 4096 || (base && url.origin !== base.origin)) return null;
  return url;
}

async function resolveHost(host, signal) {
  const resolver = new Resolver();
  signal.addEventListener('abort', () => resolver.cancel(), {once:true});
  const answers = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)]);
  return answers.flatMap(a => a.value ?? []);
}

export async function download(url, {lookup = resolveHost, request, timeoutMs = networkLimits.timeoutMs, userAgent = 'AgentTeamSEO/1.0', readErrors = false, signal:parentSignal}) {
  const controller = new AbortController();
  const signal = parentSignal ? AbortSignal.any([controller.signal,parentSignal]) : controller.signal;
  signal.throwIfAborted();
  const timer = setTimeout(()=>controller.abort(new Error('timeout')),timeoutMs);
  let onAbort;
  const deadline = new Promise((_,reject)=>{
    onAbort=()=>reject(signal.reason);
    signal.addEventListener('abort',onAbort,{once:true});
  });
  try {
    const host = url.hostname.replace(/^\[|\]$/g,'');
    const ips = isIP(host) ? [host] : await Promise.race([lookup(host, signal), deadline]);
    signal.throwIfAborted();
    if (!ips.length || !ips.every(isPublic)) throw new Error('DNS/IP');
    // Kết nối thẳng IP đã kiểm, giữ hostname gốc cho Host và chứng chỉ TLS.
    const get = request ?? (url.protocol === 'https:' ? httpsGet : httpGet);
    const res = await Promise.race([new Promise((resolve,reject) => {
      get({
        hostname:ips[0], servername:isIP(host) ? undefined : host, port:url.port || undefined,
        path:url.pathname + url.search, signal, agent:false,
        headers:{host:url.host, 'user-agent':userAgent, 'accept-encoding':'identity'},
      }, resolve).once('error', reject);
    }), deadline]);
    const {statusCode:status, headers} = res;
    if (status < 200 || (status >= 300 && (!readErrors || status < 400))) {
      res.destroy();
      return {status,headers};
    }
    if (headers['content-encoding'] && headers['content-encoding'] !== 'identity') {
      res.destroy();
      throw new Error('encoding');
    }
    const read = async () => {
      const chunks = [];
      let bytes = 0;
      for await (const chunk of res) {
        bytes += chunk.length;
        if (bytes > networkLimits.bytes) throw new Error('size');
        chunks.push(chunk);
      }
      return Buffer.concat(chunks).toString('utf8');
    };
    const robotsHeaders = res.headersDistinct?.['x-robots-tag'];
    return {status, headers, robotsHeaders, body:await Promise.race([read(), deadline])};
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort',onAbort);
  }
}
