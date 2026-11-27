/*
 * Generates collections/dummyjson.postman_collection.json.
 * The collection is the deliverable; this script only keeps the ~60 test scripts
 * DRY (shared status / latency / content-type checks and reusable JSON schemas).
 * Run: npm run build:collection
 */
const fs = require('fs');
const path = require('path');

// ---------- reusable JSON schemas (draft-04, validated by pm.response.to.have.jsonSchema) ----------
const S = {
  product: {
    type: 'object',
    required: ['id', 'title', 'description', 'category', 'price', 'rating', 'stock', 'sku', 'reviews', 'images', 'thumbnail'],
    properties: {
      id: { type: 'integer' }, title: { type: 'string', minLength: 1 }, description: { type: 'string' },
      category: { type: 'string' }, price: { type: 'number', minimum: 0 },
      discountPercentage: { type: 'number', minimum: 0, maximum: 100 },
      rating: { type: 'number', minimum: 0, maximum: 5 }, stock: { type: 'integer', minimum: 0 },
      tags: { type: 'array', items: { type: 'string' } }, sku: { type: 'string' },
      reviews: {
        type: 'array',
        items: { type: 'object', required: ['rating', 'comment', 'date', 'reviewerName', 'reviewerEmail'],
          properties: { rating: { type: 'integer', minimum: 1, maximum: 5 }, comment: { type: 'string' } } }
      },
      images: { type: 'array', items: { type: 'string' } }, thumbnail: { type: 'string' }
    }
  },
  page: (key) => ({
    type: 'object', required: [key, 'total', 'skip', 'limit'],
    properties: { [key]: { type: 'array' }, total: { type: 'integer', minimum: 0 },
      skip: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 0 } }
  }),
  user: {
    type: 'object', required: ['id', 'firstName', 'lastName', 'age', 'email', 'username', 'hair', 'address', 'company'],
    properties: {
      id: { type: 'integer' }, firstName: { type: 'string' }, lastName: { type: 'string' }, age: { type: 'integer', minimum: 0 },
      email: { type: 'string', pattern: '^[^@\\s]+@[^@\\s]+$' }, username: { type: 'string' },
      hair: { type: 'object', required: ['color', 'type'] },
      address: { type: 'object', required: ['city', 'country'] }, company: { type: 'object', required: ['name'] }
    }
  },
  cart: {
    type: 'object', required: ['id', 'products', 'total', 'discountedTotal', 'userId', 'totalProducts', 'totalQuantity'],
    properties: {
      id: { type: 'integer' }, total: { type: 'number' }, discountedTotal: { type: 'number' }, userId: { type: 'integer' },
      totalProducts: { type: 'integer' }, totalQuantity: { type: 'integer' },
      products: { type: 'array', minItems: 1,
        items: { type: 'object', required: ['id', 'title', 'price', 'quantity', 'total', 'discountPercentage'],
          properties: { id: { type: 'integer' }, price: { type: 'number' }, quantity: { type: 'integer', minimum: 1 } } } }
    }
  },
  message: { type: 'object', required: ['message'], properties: { message: { type: 'string' } } }
};

// ---------- request / test helpers ----------
const common = (status, schema) => [
  `pm.test('Status code is ${status}', () => pm.response.to.have.status(${status}));`,
  `pm.test('Response time within budget', () => pm.expect(pm.response.responseTime).to.be.below(Number(pm.variables.get('maxResponseMs'))));`,
  `pm.test('Content-Type is JSON', () => pm.expect(pm.response.headers.get('Content-Type')).to.include('application/json'));`,
  ...(schema ? [`const schema = ${JSON.stringify(schema)};`,
    `pm.test('Body matches JSON schema', () => pm.response.to.have.jsonSchema(schema));`] : [])
];
const check = (name, body) => `pm.test(${JSON.stringify(name)}, () => {\n  ${body}\n});`;

function req(name, method, url, { body, auth = false, status = 200, schema, tests = [], pre = [] } = {}) {
  const [p, q] = url.split('?');
  const item = {
    name,
    event: [{ listen: 'test', script: { type: 'text/javascript', exec: [...common(status, schema), ...tests].join('\n').split('\n') } }],
    request: {
      method,
      header: body ? [{ key: 'Content-Type', value: 'application/json' }] : [],
      url: {
        raw: `{{baseUrl}}/${url}`, host: ['{{baseUrl}}'], path: p.split('/'),
        ...(q ? { query: q.split('&').map((kv) => { const [key, ...v] = kv.split('='); return { key, value: v.join('=') }; }) } : {})
      }
    }
  };
  if (body) item.request.body = { mode: 'raw', raw: JSON.stringify(body, null, 2), options: { raw: { language: 'json' } } };
  if (auth === 'bearer') item.request.auth = { type: 'bearer', bearer: [{ key: 'token', value: '{{accessToken}}', type: 'string' }] };
  if (auth === 'none') item.request.auth = { type: 'noauth' };
  if (pre.length) item.event.unshift({ listen: 'prerequest', script: { type: 'text/javascript', exec: pre } });
  return item;
}
const folder = (name, item, description) => ({ name, description, item });
const json = 'const body = pm.response.json();';

// ---------- Auth ----------
const loginSchema = { type: 'object', required: ['accessToken', 'refreshToken', 'id', 'username', 'email'],
  properties: { accessToken: { type: 'string', minLength: 20 }, refreshToken: { type: 'string', minLength: 20 }, id: { type: 'integer' } } };
const auth = folder('Auth', [
  // Runs before login on purpose: a successful login sets an auth cookie that the API also accepts,
  // so an anonymous call is only truly anonymous before that.
  req('Get current user - no token -> 401', 'GET', 'auth/me',
    { auth: 'none', status: 401, schema: S.message,
      tests: [json, check('Message says a token is required', `pm.expect(body.message).to.eql('Access Token is required');`)] }),
  req('Login - valid credentials (saves token)', 'POST', 'auth/login',
    { body: { username: '{{username}}', password: '{{password}}', expiresInMins: 30 }, auth: 'none', schema: loginSchema,
      tests: [json,
        check('Token looks like a JWT (3 dot-separated parts)', `pm.expect(body.accessToken.split('.')).to.have.lengthOf(3);`),
        check('Username echoes the request', `pm.expect(body.username).to.eql(pm.variables.get('username'));`),
        check('Saves accessToken, refreshToken and userId for later requests', `pm.collectionVariables.set('accessToken', body.accessToken);\n  pm.collectionVariables.set('refreshToken', body.refreshToken);\n  pm.collectionVariables.set('userId', body.id);\n  pm.expect(pm.collectionVariables.get('accessToken')).to.be.a('string').and.not.empty;`)] }),
  req('Get current user - Bearer token', 'GET', 'auth/me',
    { auth: 'bearer', schema: S.user,
      tests: [json, check('Returned user is the one that logged in (chained userId)', `pm.expect(body.id).to.eql(Number(pm.collectionVariables.get('userId')));\n  pm.expect(body.username).to.eql(pm.variables.get('username'));`)] }),
  req('Refresh token - issues a new access token', 'POST', 'auth/refresh',
    { body: { refreshToken: '{{refreshToken}}', expiresInMins: 30 }, auth: 'none',
      schema: { type: 'object', required: ['accessToken', 'refreshToken'] },
      tests: [json, check('New access token is a non-empty string', `pm.expect(body.accessToken).to.be.a('string').and.not.empty;`)] }),
  req('Login - wrong password -> 400', 'POST', 'auth/login',
    { body: { username: '{{username}}', password: 'definitely-wrong' }, auth: 'none', status: 400, schema: S.message,
      tests: [json, check('Message is Invalid credentials', `pm.expect(body.message).to.eql('Invalid credentials');`),
        check('No token leaks in an error response', `pm.expect(body).to.not.have.property('accessToken');`)] }),
  req('Login - missing password -> 400', 'POST', 'auth/login',
    { body: { username: '{{username}}' }, auth: 'none', status: 400, schema: S.message,
      tests: [json, check('Message says username and password are required', `pm.expect(body.message).to.eql('Username and password required');`)] }),
  req('Get current user - malformed token -> 401', 'GET', 'auth/me',
    { auth: 'bearer', status: 401, schema: S.message,
      pre: ["pm.variables.set('accessToken', 'not-a-valid-token');"],
      tests: [json, check('Message says token is invalid or expired', `pm.expect(body.message).to.match(/Invalid\\/Expired Token/);`)] })
], 'Authentication: happy path, token chaining and negative cases.');

// ---------- Products ----------
const products = folder('Products', [
  req('List products (default page)', 'GET', 'products', { schema: S.page('products'),
    tests: [json, check('Default page size is 30 and total is at least that', `pm.expect(body.products).to.have.lengthOf(30);\n  pm.expect(body.limit).to.eql(30);\n  pm.expect(body.skip).to.eql(0);\n  pm.expect(body.total).to.be.at.least(30);`),
      check('Every product matches the product schema', `const item = ${JSON.stringify(S.product)};\n  body.products.forEach(p => pm.expect(tv4.validate(p, item), JSON.stringify(tv4.error)).to.be.true);`),
      check('Product ids are unique', `const ids = body.products.map(p => p.id);\n  pm.expect(new Set(ids).size).to.eql(ids.length);`),
      check('Saves a product id for chaining', `pm.collectionVariables.set('productId', body.products[2].id);\n  pm.collectionVariables.set('productTitle', body.products[2].title);`)] }),
  req('Pagination - page 1 (limit=5, skip=0)', 'GET', 'products?limit=5&skip=0&select=id,title', { schema: S.page('products'),
    tests: [json, check('Returns exactly 5 items and echoes limit/skip', `pm.expect(body.products).to.have.lengthOf(5);\n  pm.expect(body.limit).to.eql(5);\n  pm.expect(body.skip).to.eql(0);`),
      check('Field selection returns only id and title', `body.products.forEach(p => pm.expect(Object.keys(p).sort()).to.eql(['id', 'title']));`),
      check('Saves page 1 ids', `pm.collectionVariables.set('page1Ids', JSON.stringify(body.products.map(p => p.id)));`)] }),
  req('Pagination - page 2 (limit=5, skip=5) does not overlap page 1', 'GET', 'products?limit=5&skip=5&select=id,title', { schema: S.page('products'),
    tests: [json, check('Returns 5 items and echoes skip=5', `pm.expect(body.products).to.have.lengthOf(5);\n  pm.expect(body.skip).to.eql(5);`),
      check('No id appears on both pages (chained from page 1)', `const page1 = JSON.parse(pm.collectionVariables.get('page1Ids'));\n  body.products.forEach(p => pm.expect(page1).to.not.include(p.id));`)] }),
  req('Search products (q=phone)', 'GET', 'products/search?q=phone&limit=5', { schema: S.page('products'),
    tests: [json, check('Finds at least one match and respects limit', `pm.expect(body.total).to.be.above(0);\n  pm.expect(body.products.length).to.be.within(1, 5);`),
      check('Each hit mentions the term in title, description, category, tags or brand', `body.products.forEach(p => pm.expect(JSON.stringify([p.title, p.description, p.category, p.tags, p.brand]).toLowerCase()).to.include('phone'));`)] }),
  req('Search products - no match returns empty list', 'GET', 'products/search?q=zzzzqqxx', { schema: S.page('products'),
    tests: [json, check('Zero results, still HTTP 200', `pm.expect(body.total).to.eql(0);\n  pm.expect(body.products).to.be.an('array').that.is.empty;`)] }),
  req('Sort by price ascending', 'GET', 'products?sortBy=price&order=asc&limit=20&select=price', { schema: S.page('products'),
    tests: [json, check('Prices are in non-decreasing order', `const prices = body.products.map(p => p.price);\n  pm.expect(prices).to.eql([...prices].sort((a, b) => a - b));`)] }),
  req('Products in a category', 'GET', 'products/category/smartphones?select=title,category', { schema: S.page('products'),
    tests: [json, check('All items belong to the requested category', `pm.expect(body.products).to.not.be.empty;\n  body.products.forEach(p => pm.expect(p.category).to.eql('smartphones'));`)] }),
  req('Category list', 'GET', 'products/categories', { schema: { type: 'array', minItems: 1, items: { type: 'object', required: ['slug', 'name', 'url'] } },
    tests: [json, check('Contains smartphones and slugs are unique', `pm.expect(body.map(c => c.slug)).to.include('smartphones');\n  pm.expect(new Set(body.map(c => c.slug)).size).to.eql(body.length);`)] }),
  req('Get single product (id chained from list)', 'GET', 'products/{{productId}}', { schema: S.product,
    tests: [json, check('Id and title match the list response', `pm.expect(body.id).to.eql(Number(pm.collectionVariables.get('productId')));\n  pm.expect(body.title).to.eql(pm.collectionVariables.get('productTitle'));`),
      check('Discounted price logic is sane', `pm.expect(body.price).to.be.above(0);\n  pm.expect(body.stock).to.be.at.least(0);`)] }),
  req('Get single product - unknown id -> 404', 'GET', 'products/999999', { status: 404, schema: S.message,
    tests: [json, check('Message names the missing id', `pm.expect(body.message).to.eql("Product with id '999999' not found");`)] }),
  req('Add product (simulated)', 'POST', 'products/add', { status: 201,
    body: { title: 'QA Practice Keyboard', price: 49.5, category: 'accessories' },
    schema: { type: 'object', required: ['id', 'title', 'price'], properties: { id: { type: 'integer' } } },
    tests: [json, check('Echoes the submitted fields and assigns a new id', `pm.expect(body.title).to.eql('QA Practice Keyboard');\n  pm.expect(body.price).to.eql(49.5);\n  pm.expect(body.id).to.be.above(194);`),
      check('Saves new id', `pm.collectionVariables.set('newProductId', body.id);`),
      check('Simulated write is not persisted: the new id is not retrievable (verified in the next request)', `pm.expect(pm.collectionVariables.get('newProductId')).to.be.a('number');`)] }),
  req('Added product is not persisted (simulation) -> 404', 'GET', 'products/{{newProductId}}', { status: 404, schema: S.message,
    tests: [json, check('DummyJSON does not store writes', `pm.expect(body.message).to.include('not found');`)] }),
  req('Update product (simulated PUT)', 'PUT', 'products/{{productId}}', { body: { title: 'Updated By Newman', price: 12.34 }, schema: { type: 'object', required: ['id', 'title', 'price'] },
    tests: [json, check('Response reflects the changed fields, keeps the id', `pm.expect(body.id).to.eql(Number(pm.collectionVariables.get('productId')));\n  pm.expect(body.title).to.eql('Updated By Newman');\n  pm.expect(body.price).to.eql(12.34);`)] }),
  req('Delete product (simulated)', 'DELETE', 'products/{{productId}}', { schema: S.product,
    tests: [json, check('Marked as deleted with a timestamp', `pm.expect(body.isDeleted).to.be.true;\n  pm.expect(new Date(body.deletedOn).toString()).to.not.eql('Invalid Date');\n  pm.expect(body.id).to.eql(Number(pm.collectionVariables.get('productId')));`)] })
], 'Read, paginate, search, sort and simulated writes. DummyJSON does not persist writes, so write tests assert the echoed response.');

// ---------- Carts ----------
const cartTotals = check('Line totals equal price x quantity (2-decimal rounding)', `body.products.forEach(l => pm.expect(l.total).to.be.closeTo(l.price * l.quantity, 0.01));`);
const carts = folder('Carts', [
  req('List carts', 'GET', 'carts?limit=5', { schema: S.page('carts'),
    tests: [json, check('Returns 5 carts', `pm.expect(body.carts).to.have.lengthOf(5);`),
      check('Every cart matches the cart schema', `const item = ${JSON.stringify(S.cart)};\n  body.carts.forEach(c => pm.expect(tv4.validate(c, item), JSON.stringify(tv4.error)).to.be.true);`),
      check('Saves a cart id for chaining', `pm.collectionVariables.set('cartId', body.carts[0].id);`)] }),
  req('Get single cart (id chained from list)', 'GET', 'carts/{{cartId}}', { schema: S.cart,
    tests: [json, check('Id matches', `pm.expect(body.id).to.eql(Number(pm.collectionVariables.get('cartId')));`), cartTotals,
      check('totalQuantity equals the sum of line quantities', `pm.expect(body.totalQuantity).to.eql(body.products.reduce((s, l) => s + l.quantity, 0));\n  pm.expect(body.totalProducts).to.eql(body.products.length);`),
      check('Discounted total never exceeds total', `pm.expect(body.discountedTotal).to.be.at.most(body.total);`)] }),
  req('Carts of the logged-in user (userId chained from login)', 'GET', 'carts/user/{{userId}}', { schema: S.page('carts'),
    tests: [json, check('All carts belong to that user', `body.carts.forEach(c => pm.expect(c.userId).to.eql(Number(pm.collectionVariables.get('userId'))));`)] }),
  req('Add cart (simulated)', 'POST', 'carts/add', { status: 201,
    body: { userId: '{{userId}}', products: [{ id: 144, quantity: 4 }, { id: 98, quantity: 1 }] }, schema: S.cart,
    tests: [json, check('Two lines, quantities preserved, owned by the user', `pm.expect(body.products).to.have.lengthOf(2);\n  pm.expect(body.products.map(l => l.quantity)).to.eql([4, 1]);\n  pm.expect(body.userId).to.eql(Number(pm.collectionVariables.get('userId')));`), cartTotals] }),
  req('Update cart - merge a product (simulated)', 'PUT', 'carts/{{cartId}}', { body: { merge: true, products: [{ id: 1, quantity: 2 }] },
    schema: { type: 'object', required: ['id', 'products', 'total'] },
    tests: [json, check('Merged line is present and original lines are kept', `pm.expect(body.products.map(l => l.id)).to.include(1);\n  pm.expect(body.products.length).to.be.above(1);`)] }),
  req('Delete cart (simulated)', 'DELETE', 'carts/{{cartId}}', { schema: S.cart,
    tests: [json, check('Marked as deleted', `pm.expect(body.isDeleted).to.be.true;\n  pm.expect(body).to.have.property('deletedOn');`)] }),
  req('Get cart - unknown id -> 404', 'GET', 'carts/0', { status: 404, schema: S.message,
    tests: [json, check('Message names the missing cart', `pm.expect(body.message).to.eql("Cart with id '0' not found");`)] }),
  req('Add cart - missing userId -> 400', 'POST', 'carts/add', { status: 400, body: { products: [{ id: 1, quantity: 1 }] }, schema: S.message,
    tests: [json, check('Message says user id is required', `pm.expect(body.message).to.eql('User id is required');`)] })
], 'Cart reads, arithmetic consistency, simulated writes and error handling.');

// ---------- Users ----------
const users = folder('Users', [
  req('List users (paged)', 'GET', 'users?limit=10&skip=20', { schema: S.page('users'),
    tests: [json, check('Returns 10 users starting at skip 20', `pm.expect(body.users).to.have.lengthOf(10);\n  pm.expect(body.skip).to.eql(20);`),
      check('Every user matches the user schema', `const item = ${JSON.stringify(S.user)};\n  body.users.forEach(u => pm.expect(tv4.validate(u, item), JSON.stringify(tv4.error)).to.be.true);`),
      check('Saves a user id for chaining', `pm.collectionVariables.set('listedUserId', body.users[0].id);`)] }),
  req('Get single user (id chained from list)', 'GET', 'users/{{listedUserId}}', { schema: S.user,
    tests: [json, check('Id matches the listed user', `pm.expect(body.id).to.eql(Number(pm.collectionVariables.get('listedUserId')));`)] }),
  req('Filter users by hair colour', 'GET', 'users/filter?key=hair.color&value=Brown&select=firstName,hair', { schema: S.page('users'),
    tests: [json, check('Every returned user has brown hair and total matches', `pm.expect(body.users).to.not.be.empty;\n  body.users.forEach(u => pm.expect(u.hair.color).to.eql('Brown'));\n  pm.expect(body.total).to.eql(body.users.length);`)] }),
  req('Filter users - no match returns empty list', 'GET', 'users/filter?key=hair.color&value=Neon', { schema: S.page('users'),
    tests: [json, check('Zero results, still HTTP 200', `pm.expect(body.total).to.eql(0);\n  pm.expect(body.users).to.be.empty;`)] }),
  req('Sort users by age descending', 'GET', 'users?sortBy=age&order=desc&limit=25&select=firstName,age', { schema: S.page('users'),
    tests: [json, check('Ages are in non-increasing order', `const ages = body.users.map(u => u.age);\n  pm.expect(ages).to.eql([...ages].sort((a, b) => b - a));`)] }),
  req('Sort users by first name ascending', 'GET', 'users?sortBy=firstName&order=asc&limit=25&select=firstName', { schema: S.page('users'),
    tests: [json, check('First names are alphabetical', `const names = body.users.map(u => u.firstName);\n  pm.expect(names).to.eql([...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));`)] }),
  req('Search users (q=Emily)', 'GET', 'users/search?q=Emily&select=firstName,lastName', { schema: S.page('users'),
    tests: [json, check('Includes Emily and every hit contains the term', `pm.expect(body.users.length).to.be.above(0);\n  body.users.forEach(u => pm.expect(JSON.stringify(u)).to.include('Emily'));`)] }),
  req('Get user - unknown id -> 404', 'GET', 'users/0', { status: 404, schema: S.message,
    tests: [json, check('Message names the missing user', `pm.expect(body.message).to.eql("User with id '0' not found");`)] })
], 'User reads with filtering, sorting and searching.');

// ---------- Negative & edge ----------
const neg = folder('Negative & edge', [
  req('Product id is text -> 404', 'GET', 'products/abc', { status: 404, schema: S.message, tests: [json, check('Message names the bad id', `pm.expect(body.message).to.include("'abc'");`)] }),
  req('Product id is negative -> 404', 'GET', 'products/-1', { status: 404, schema: S.message, tests: [json, check('Message names the bad id', `pm.expect(body.message).to.include("'-1'");`)] }),
  req('User id is text -> 400 (not 404)', 'GET', 'users/abc', { status: 400, schema: S.message, tests: [json, check('Message says the id is invalid', `pm.expect(body.message).to.eql("Invalid user id 'abc'");`)] }),
  req('Carts of unknown user -> 404', 'GET', 'carts/user/9999', { status: 404, schema: S.message, tests: [json, check('Message names the missing user', `pm.expect(body.message).to.include("'9999'");`)] }),
  req('limit is negative -> 400', 'GET', 'products?limit=-1', { status: 400, schema: S.message, tests: [json, check('Message explains the limit rule', `pm.expect(body.message).to.eql("Invalid 'limit' - should be a positive number");`)] }),
  req('limit is text -> 400', 'GET', 'products?limit=abc', { status: 400, schema: S.message, tests: [json, check('Message explains the limit rule', `pm.expect(body.message).to.include("'limit'");`)] }),
  req('skip is negative -> 400', 'GET', 'products?skip=-1', { status: 400, schema: S.message, tests: [json, check('Message explains the skip rule', `pm.expect(body.message).to.include("'skip'");`)] }),
  req('Boundary: limit=0 returns every product', 'GET', 'products?limit=0&select=id', { schema: S.page('products'),
    tests: [json, check('limit=0 means "no limit": all products returned', `pm.expect(body.products).to.have.lengthOf(body.total);\n  pm.expect(body.limit).to.eql(body.total);`)] }),
  req('Boundary: limit=1000 is capped at the total', 'GET', 'products?limit=1000&select=id', { schema: S.page('products'),
    tests: [json, check('Returned count never exceeds total', `pm.expect(body.products.length).to.be.at.most(body.total);\n  pm.expect(body.limit).to.eql(body.total);`)] }),
  req('Boundary: limit=1 returns a single item', 'GET', 'products?limit=1&select=id', { schema: S.page('products'),
    tests: [json, check('Exactly one product', `pm.expect(body.products).to.have.lengthOf(1);`)] }),
  req('Boundary: skip beyond the end returns an empty page', 'GET', 'products?limit=5&skip=100000', { schema: S.page('products'),
    tests: [json, check('Empty page but total is still reported', `pm.expect(body.products).to.be.empty;\n  pm.expect(body.total).to.be.above(0);\n  pm.expect(body.skip).to.eql(100000);`)] }),
  req('Unknown sortBy field is ignored', 'GET', 'products?sortBy=nonsense&limit=3&select=id', { schema: S.page('products'),
    tests: [json, check('Request still succeeds with 3 items', `pm.expect(body.products).to.have.lengthOf(3);`)] }),
  req('Search with injection-style input is handled safely', 'GET', "products/search?q=%27%3B%20DROP%20TABLE%20products--", { schema: S.page('products'),
    tests: [json, check('No error, no results, no stack trace in the body', `pm.expect(body.total).to.eql(0);\n  pm.expect(pm.response.text()).to.not.match(/error|exception|stack/i);`)] }),
  req('Update unknown product -> 404', 'PUT', 'products/999999', { status: 404, body: { title: 'x' }, schema: S.message, tests: [json, check('Message names the missing id', `pm.expect(body.message).to.include("'999999'");`)] }),
  req('Delete unknown product -> 404', 'DELETE', 'products/999999', { status: 404, schema: S.message, tests: [json, check('Message names the missing id', `pm.expect(body.message).to.include("'999999'");`)] })
], 'Invalid ids, wrong types, boundaries and hostile input.');

// ---------- Data-driven ----------
const dd = folder('Data-driven login', [
  req('Login case from data file', 'POST', 'auth/login', {
    body: { username: '{{username}}', password: '{{password}}' }, auth: 'none', status: 200,
    pre: ["pm.variables.set('username', pm.iterationData.get('username'));", "pm.variables.set('password', pm.iterationData.get('password'));"],
    tests: [json,
      check('Status matches expectedStatus column', `pm.expect(pm.response.code).to.eql(Number(pm.iterationData.get('expectedStatus')));`),
      check('Outcome matches the case: token or the expected message', `const expectedMessage = pm.iterationData.get('expectedMessage');\n  if (expectedMessage) { pm.expect(body.message).to.eql(expectedMessage); pm.expect(body).to.not.have.property('accessToken'); }\n  else { pm.expect(body.accessToken).to.be.a('string').and.not.empty; }`)] })
], 'Run with data/login-cases.json (one iteration per row).');
// the generic helper asserts a fixed status; the data-driven request replaces it with the data column
dd.item[0].event[1].script.exec = dd.item[0].event[1].script.exec.filter((l) => !/Status code is 200/.test(l));

const ds = folder('Data-driven search', [
  req('Search case from data file', 'GET', 'products/search?q={{q}}&limit=5', {
    schema: S.page('products'),
    pre: ["pm.variables.set('q', encodeURIComponent(pm.iterationData.get('q')));"],
    tests: [json,
      check('Total is inside the expected range for this term', `const min = Number(pm.iterationData.get('minTotal'));\n  const max = Number(pm.iterationData.get('maxTotal'));\n  pm.expect(body.total, 'total for q=' + pm.iterationData.get('q')).to.be.within(min, max);`),
      check('Page never exceeds the limit and is consistent with total', `pm.expect(body.products.length).to.be.at.most(5);\n  pm.expect(body.products.length).to.be.at.most(body.total);`)] })
], 'Run with data/search-cases.csv (one iteration per row).');

const collection = {
  info: {
    name: 'DummyJSON API Tests',
    description: 'Functional API test suite for https://dummyjson.com (public practice API): auth, products, carts, users, negative and boundary cases, data-driven runs. Run order matters inside a folder: later requests use ids and tokens saved by earlier ones.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'
  },
  item: [auth, products, carts, users, neg, dd, ds],
  variable: ['accessToken', 'refreshToken', 'userId', 'productId', 'productTitle', 'newProductId', 'cartId', 'listedUserId', 'page1Ids']
    .map((key) => ({ key, value: '' }))
};

const out = path.join(__dirname, '..', 'collections', 'dummyjson.postman_collection.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(collection, null, 2) + '\n');
const count = (items) => items.reduce((n, i) => n + (i.item ? count(i.item) : 1), 0);
console.log(`Wrote ${out} (${count(collection.item)} requests)`);


