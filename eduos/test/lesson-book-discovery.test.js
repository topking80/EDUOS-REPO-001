import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {bookLinks,reviewedBook} from "../public/app/lesson-book-discovery.js";
test("search is encoded, allowlisted, link-only and exact ISBN is validated",()=>{
  const items=bookLinks("keyword","Moby-Dick & whales");
  assert.equal(items.length,4);
  assert.equal(items[1].search,true);
  assert.equal(new URL(items[1].url).searchParams.get("q"),"Moby-Dick & whales");
  assert.ok(items.filter(x=>!x.search).every(x=>!new URL(x.url).search));
  assert.equal(new URL(bookLinks("isbn","978-0-306-40615-7")[1].url).searchParams.get("q"),"9780306406157");
  assert.equal(new URL(bookLinks("isbn","0-306-40615-2")[1].url).searchParams.get("q"),"0306406152");
  for(const [kind,value] of [["isbn","9780306406158"],["isbn","123"],["keyword",""],["keyword","a".repeat(101)],["keyword","teacher@example.invalid"],["keyword","https://fake.invalid"],["keyword","12345678"],["constructor","x"],["keyword",null]])
    assert.equal(bookLinks(kind,value),null);
});
test("reviewed exact edition canonicalizes and never asserts unrestricted copying",()=>{
  const examples=[
    ["gutenberg","https://www.gutenberg.org/ebooks/7256?tracking=x#chapter","https://www.gutenberg.org/ebooks/7256"],
    ["openlibrary","https://openlibrary.org/books/OL123M/Fiction?token=ignored#section","https://openlibrary.org/books/OL123M"],
    ["openstax","https://openstax.org/details/books/astronomy-2e","https://openstax.org/details/books/astronomy-2e"],
    ["loc","https://www.loc.gov/item/2017654321","https://www.loc.gov/item/2017654321/"]];
  for(const [provider,url,canonical] of examples){
    const s=reviewedBook(provider,"Public title",url,"Edition 2",true);
    assert.equal(s.url,canonical);assert.equal(s.id,"book:"+canonical);assert.match(s.rights,/Link only.*teacher reviewed access and terms/);assert.ok(s.policy.startsWith("https://"));
    assert.equal(s.note,"Edition 2");
  }
});
test("invalid source, account, search, download, cross-host, or unreviewed record is refused",()=>{
  for(const [provider,url] of [
    ["gutenberg","http://www.gutenberg.org/ebooks/7256"],["gutenberg","https://www.gutenberg.org.evil.invalid/ebooks/7256"],
    ["gutenberg","https://secret:pass@www.gutenberg.org/ebooks/7256"],["gutenberg","https://www.gutenberg.org/ebooks/search/"],
    ["openlibrary","https://openlibrary.org/works/OL123W"],["openlibrary","https://openlibrary.org/account/loans"],
    ["openstax","https://openstax.org/subjects"],["openstax","https://openstax.org/assets/foo.pdf"],
    ["loc","https://www.loc.gov/books/?q=text"],["constructor","https://www.loc.gov/item/test/"]])
    assert.equal(reviewedBook(provider,"Title",url,"",true),null);
  const url="https://www.gutenberg.org/ebooks/7256";
  for(const reviewed of [false,"true",undefined])assert.equal(reviewedBook("gutenberg","Title",url,"",reviewed),null);
  assert.equal(reviewedBook("gutenberg","x".repeat(161),url,"",true),null);
  assert.equal(reviewedBook("gutenberg","x",url,"x".repeat(181),true),null);
  assert.equal(reviewedBook("gutenberg","x",url,"\nsecret",true),null);
});
test("teacher entrypoint and CSP preserve rights review and old source search",()=>{
  const html=fs.readFileSync(new URL("../src/lesson-studio.html",import.meta.url),"utf8");
  assert.match(html,/id="bookDiscovery"/);assert.match(html,/id="bookReview" type="checkbox" required/);
  assert.match(html,/id="search"/);assert.match(html,/id="custom"/);
  assert.match(html,/connect-src 'self'/);
  const js=fs.readFileSync(new URL("../public/app/lesson-book-discovery.js",import.meta.url),"utf8");
  assert.doesNotMatch(js,/\bfetch\(|XMLHttpRequest|localStorage|sessionStorage/);
});
