// A sample of Google Search Central rules, scoped to product/review snippets.
const base = 'https://developers.google.com/search/docs/appearance/structured-data/';
const rules = {
  Product:['product-snippet',['name','offers|review|aggregateRating'],['review','aggregateRating','offers']],
  Offer:['product-snippet',['price|priceSpecification.price'],['priceCurrency|priceSpecification.priceCurrency','availability']],
  Review:['review-snippet',['author','reviewRating.ratingValue'],['datePublished']],
  Article:['article',[],['headline','image','author','datePublished']],
  Organization:['organization',[],['name','url','logo']],
  LocalBusiness:['local-business',['name','address'],['telephone','url']],
  BreadcrumbList:['breadcrumb',['itemListElement'],[]],
};

function present(value) {
  if (Array.isArray(value)) return value.length>0;
  if (typeof value === 'string') return !!value.trim();
  if (typeof value === 'number') return Number.isFinite(value);
  return value && typeof value === 'object' && Object.keys(value).length > 0;
}

function missing(node, fields) {
  function valid(path) {
    const value=path.split('.').reduce((v,k)=>v?.[k],node);
    if (!present(value)) return false;
    if (['name','headline'].includes(path)) return typeof value==='string';
    if (['address','offers','review','aggregateRating','author','itemReviewed'].includes(path)) return typeof value==='object';
    if (path.endsWith('priceCurrency')) return typeof value==='string' && /^[A-Z]{3}$/.test(value);
    if (path==='position') return Number.isSafeInteger(value) && value>=1;
    return true;
  }
  return fields.filter(field => !field.split('|').some(valid))
    .map(field=>field.startsWith('priceCurrency|') ? 'priceCurrency' : field);
}

export function checkSchema(blocks, visibleText) {
  const results = [];
  const limit = {error:'schema-limit'};
  const partial = () => [...results,limit];
  let checks = 4096, issues = 256;
  let bytes = 65536 - Buffer.byteLength(JSON.stringify([limit]));
  function record(row) {
    bytes -= Buffer.byteLength(JSON.stringify(row))+1;
    issues -= row.error ? 1 : row.required.length+row.recommended.length+row.mismatch.length;
    if (bytes<0 || issues<0) return false;
    results.push(row);
    return true;
  }
  const text = visibleText.replace(/\s+/g,' ').toLowerCase();
  const numbers=new Set(text.match(/\d+(?:[.,]\d+)*/g));
  for (const block of blocks) {
    let root;
    try { root = JSON.parse(block); }
    catch {
      if (!record({error:'json-syntax'})) return partial();
      continue;
    }
    const pending = [{node:root, nestedReview:false}];
    while (pending.length) {
      const {node,nestedReview} = pending.pop();
      if (--checks<0) return partial();
      if (!node || typeof node !== 'object') continue;
      const types = node['@type'] ?? [];
      const seen = new Set();
      for (const type of Array.isArray(types) ? types : [types]) {
        if (--checks<0) return partial();
        if (typeof type !== 'string' || !Object.hasOwn(rules,type) || seen.has(type)) continue;
        seen.add(type);
        const [doc,requiredFields,recommendedFields] = rules[type];
        const required = missing(node,requiredFields);
        if (type === 'Review' && !nestedReview && !present(node.itemReviewed)) required.push('itemReviewed');
        if (type === 'Offer') {
          const price = node.price ?? node.priceSpecification?.price;
          if (present(price) && (!['string','number'].includes(typeof price) || !Number.isFinite(Number(price)) || Number(price)<0)) required.push('price');
        }
        if (type === 'BreadcrumbList' && present(node.itemListElement)) {
          const list = node.itemListElement;
          if (!Array.isArray(list) || list.length < 2) required.push('itemListElement');
          else for (const [i,item] of list.entries()) {
            if (--checks<0) return partial();
            const fields = ['position', ...(item?.item?.name ? [] : ['name']), ...(i === list.length-1 ? [] : ['item'])];
            for (const field of missing(item,fields)) required.push('itemListElement['+i+'].'+field);
            if (required.length>issues) return partial();
          }
        }
        const mismatch = ['name','headline','price'].filter(field=>{
          const value=field==='price' && type==='Offer' ? (node.price ?? node.priceSpecification?.price) : node[field];
          if (field==='price' && ['string','number'].includes(typeof value) && present(value) && Number.isFinite(Number(value))) {
            return ![String(value), ...['vi-VN','en-US'].map(locale=>Number(value).toLocaleString(locale))]
              .some(formatted=>numbers.has(formatted));
          }
          return ['number','string'].includes(typeof value) && present(value) && !text.includes(String(value).trim().toLowerCase());
        });
        if (!record({type,source:base+doc,required,recommended:missing(node,recommendedFields),mismatch})) return partial();
      }
      for (const field in node) {
        if (!Object.hasOwn(node,field)) continue;
        if (--checks<0) return partial();
        const value = node[field];
        if (value && typeof value === 'object') pending.push({node:value,nestedReview:field==='review' || (Array.isArray(node) && nestedReview)});
      }
    }
  }
  return results;
}
