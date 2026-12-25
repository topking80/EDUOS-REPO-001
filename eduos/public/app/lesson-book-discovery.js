// Book discovery creates local citation metadata and navigation links, not copies.
const catalogs = Object.freeze({
  gutenberg: {name:"Project Gutenberg", browse:"https://www.gutenberg.org/ebooks/",
    policy:"https://www.gutenberg.org/policy/license",
    rights:"Link only · check exact U.S. rights, location and edition"},
  openlibrary: {name:"Open Library", browse:"https://openlibrary.org/",
    policy:"https://openlibrary.org/help/faq/reading",
    rights:"Link only · catalog, read or borrow access is not reuse permission"},
  openstax: {name:"OpenStax", browse:"https://openstax.org/subjects",
    policy:"https://help.openstax.org/s/article/Openstax-textbook-licensing-and-customization",
    rights:"Link only · check edition license, attribution, NC and SA restrictions"},
  loc: {name:"Library of Congress", browse:"https://www.loc.gov/books/collections/",
    policy:"https://www.loc.gov/legal/security-copyright-and-privacy/understanding-copyright/",
    rights:"Link only · check the item's Rights and Access statement"},
});

function normalizeIsbn(input) {
  const code = input.replace(/[ -]/g,"").toUpperCase();
  if (/^\d{9}[\dX]$/.test(code) &&
      Array.from(code,(n,i)=>(n==="X"?10:Number(n))*(10-i)).reduce((a,b)=>a+b,0)%11===0) return code;
  if (/^97[89]\d{10}$/.test(code) &&
      Array.from(code,(n,i)=>Number(n)*(i%2===0?1:3)).reduce((a,b)=>a+b,0)%10===0) return code;
  return null;
}
export function bookLinks(kind,input) {
  if (typeof input!=="string" || input.length>100) return null;
  const query=input.trim().normalize("NFC");
  // Searches are public bibliographic terms only. Refuse URLs, email addresses,
  // and obvious long numeric identifiers outside the explicit ISBN field.
  const term=kind==="isbn"?normalizeIsbn(query):kind==="keyword" &&
    query.length>=2 && /^[\p{L}\p{M}\p{N} .,:;'’“”"()&!?-]+$/u.test(query) &&
    !/\d{7,}/.test(query)?query:null;
  if (!term) return null;
  return Object.entries(catalogs).map(([id,entry])=>{
    const url = id==="openlibrary"?new URL("https://openlibrary.org/search"):new URL(entry.browse);
    if(id==="openlibrary")url.searchParams.set("q",term);
    return {id,name:entry.name,url:url.href,policy:entry.policy,rights:entry.rights,search:id==="openlibrary"};
  });
}
function editionUrl(provider,value) {
  if(typeof value!=="string"||value.length>600) return null;
  let url;
  try {url=new URL(value.trim());} catch {return null;}
  if(url.protocol!=="https:"||url.username||url.password||url.port) return null;
  const p=url.pathname,h=url.hostname;
  // Retain only the public canonical record identifier; no query strings,
  // fragments, account links, lending endpoints, PDFs or pasted session tokens.
  let match;
  if(provider==="gutenberg"&&(h==="gutenberg.org"||h==="www.gutenberg.org")&&(match=/^\/ebooks\/([1-9]\d{0,8})\/?$/.exec(p)))
    return "https://www.gutenberg.org/ebooks/"+match[1];
  if(provider==="openlibrary"&&h==="openlibrary.org"&&(match=/^\/books\/(OL[1-9]\d{0,11}M)(?:\/[^/]+)?\/?$/.exec(p)))
    return "https://openlibrary.org/books/"+match[1];
  if(provider==="openstax"&&(h==="openstax.org"||h==="www.openstax.org")&&(match=/^\/details\/books\/([a-z0-9][a-z0-9-]{0,100})\/?$/.exec(p)))
    return "https://openstax.org/details/books/"+match[1];
  if(provider==="loc"&&(h==="loc.gov"||h==="www.loc.gov")&&(match=/^\/item\/([a-zA-Z0-9][a-zA-Z0-9.-]{0,99})\/?$/.exec(p)))
    return "https://www.loc.gov/item/"+match[1]+"/";
  return null;
}
const clean = (value,limit,required) => typeof value==="string" && value.length<=limit &&
  !/[\u0000-\u001f\u007f]/.test(value) && (!required || value.trim()) ? value.trim() : null;
export function reviewedBook(provider,title,url,note,reviewed) {
  if(typeof provider!=="string" || !Object.hasOwn(catalogs,provider) || reviewed!==true) return null;
  const record=editionUrl(provider,url), label=clean(title,160,true), remark=clean(note,180,false);
  if(!record||!label||remark===null) return null;
  const entry=catalogs[provider];
  return {id:"book:"+record,url:record,title:label,org:entry.name,rights:entry.rights+" · teacher reviewed access and terms",
    policy:entry.policy,note:remark};
}
