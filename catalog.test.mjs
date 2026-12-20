import test from 'node:test';
import assert from 'node:assert/strict';
import {searchProducts, quoteCart} from './catalog.mjs';
const p = [{id:1,n:'Marvel Tee',cat:'Tees',coll:'Marvel',tag:'New',p:1200,stock:3}];
test('search matches all words without case sensitivity', () => {
 assert.equal(searchProducts(p,'MARVEL tee').length,1);
 assert.equal(searchProducts(p,'DC tee').length,0);
});
test('quote uses catalog prices and checks combined stock', () => {
 assert.equal(quoteCart(p,[{id:1,qty:2,price:1}]).total,2400);
 assert.throws(() => quoteCart(p,[{id:1,qty:2},{id:1,qty:2}]));
 assert.throws(() => quoteCart(p,[{id:1,qty:-1}]));
});
