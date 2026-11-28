const {test: base, expect} = require('@playwright/test');

const test = base.extend({
  context: async ({context}, use) => {
    const headers = {'Access-Control-Allow-Origin':'*'};
    await context.route('https://kick.com/', route=>route.fulfill({headers,contentType:'text/html',body:'<main></main>'}));
    await context.route('https://web.kick.com/api/v1/events/browse?**',route=>route.fulfill({headers,json:{data:{events:[]}}}));
    await context.route('https://web.kick.com/api/v1/livestreams?**',route=>route.fulfill({headers,json:{data:{livestreams:[]}}}));
    await use(context);
  }
});

module.exports = {test, expect};
