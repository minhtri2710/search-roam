# Web search

Lets Pi Roam's agents search the web and code, read pages, PDFs and library documentation, and crawl sites.

Install with `pi-roam plugin install git:github.com/minhtri2710/search-roam`, remove with `pi-roam plugin remove git:github.com/minhtri2710/search-roam`.

## Tools

Free and on from the start, without a key or an account:

| Tool | For | Asks |
| --- | --- | --- |
| `beowulf__search__tools__search` | pages on the web; filters by site and day | Exa |
| `beowulf__search__tools__read` | one page, PDF, or GitHub repository, folder, file or commit | the site itself; `api.github.com` for GitHub |
| `beowulf__search__tools__code` | code examples across repositories and docs | Exa |
| `beowulf__search__tools__docs` | current documentation of one library | Context7 |
| `beowulf__search__tools__repo` | how a public GitHub repository works | DeepWiki |

Off until a person turns them on, each billed to a key a person entered:

| Switch under Paid services | What it does |
| --- | --- |
| Search with your Exa key | every `search` uses the key; only then may a call ask for `deep` |
| Fall back to Parallel, Fall back to Brave | `search` goes on to them, in this order, when the service before is out of allowance or failed. Finding nothing is an answer and never leads to another service |
| Read pages with Firecrawl | `beowulf__search__paid__scrape`: one page in a real browser |
| Crawl sites with Firecrawl | `beowulf__search__paid__crawl`: at most 20 pages, 3 links deep and 120 s; a cancelled or overlong crawl is stopped at Firecrawl too |

`beowulf__search__paid__stored` reads on in what Firecrawl read, free: pages are kept in memory for an hour, or until a restart. Every search names the service that answered and whether a key paid for it.

- `search` and `code` take one query a call, `repo` one repository.
- Search results have excerpts only; `read` gets a whole page. It gives a long one in parts: pass `nextOffset` as `offset` to go on. Each part loads the page again.
- `read` has no fallback to another service when a site fails. Private GitHub repositories can't be read: no sign-in or token on your machine is used.
- `docs` takes a library's name or its Context7 id, and names other matches in case the first is the wrong one.
- `scrape` gives the main content of a page, without menus and footers, and waits at most 60 s. A crawl that runs out of time gives the pages read until then.

## Settings

All of it is in one entry, **Web search**, at Global. Add one in a project to decide differently there; the nearest one decides. A new one starts with the free tools as you choose and every paid service off.

- **Find and read the web** and **Code and docs** have one switch per tool. Agents that are Admin of a place may turn these on and off there too, unless you turn off that they manage them.
- **Paid services** has one switch per service, which only people can turn on. Mind one case: switches that are off in a project cover those on at Global. People who are Editor there, and an agent you made Admin of it, can remove them and so put those of Global in effect.
- **Keys** are shown at Global alone and to Pi's owners alone. A key is kept encrypted by Pi's Secrets, is never shown again, and never reaches a session, a prompt, a log or an error. It is not read from files, the environment or a tool's arguments. A key alone changes nothing: its switch has to be on too.

### Updating from four entries

Version 0.2.0 had four entries. After an update from it:

- `search` and `read` stay as they were set, at every place.
- `code`, `docs`, `repo` and every paid service are off everywhere: turn on again what you use. What a project had set for them is not taken over, so set it there again before you turn them on at Global.
- Saved keys stay and need no entering again.
- `lookup__code`, `lookup__docs` and `lookup__repo` are now `tools__code`, `tools__docs` and `tools__repo`. The other names are the same.

Going back to 0.2.0 brings the four entries back as they were. What you changed since stays only for `search`, `read` and the keys.

## Services

Read in each service's own documentation on 2027-01-01; prices change, so check them before you enter a key.

| Service | Key | Free | Price | Gets | Limits |
| --- | --- | --- | --- | --- | --- |
| [Exa MCP](https://exa.ai/docs/get-started/exa-mcp) | no | yes, limit not published | none | query, filters, IP; [may train on queries](https://exa.ai/privacy-policy) | seen to end after a few calls within minutes |
| [Exa API](https://exa.ai/pricing) | yes | $10 credit a month | per 1,000: auto $7, deep $12, up to 10 results each | query, filters | |
| [Context7](https://context7.com/docs/plans-pricing) | no | yes, low limits | none without a key | library, topic, IP | |
| [DeepWiki](https://docs.devin.ai/work-with-devin/deepwiki-mcp) | no | yes | none | repository, question, IP | public repositories it has indexed |
| [GitHub API](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) | no | yes | none | repository, path, IP | 60 requests an hour for each IP |
| [Parallel](https://docs.parallel.ai/getting-started/pricing) | yes | $5 a month with a card | fast, used here: $1 per 1,000 | query, filters | 600 a minute |
| [Brave](https://api-dashboard.search.brave.com/documentation/pricing) | yes, with a payment method | $5 a month | $5 per 1,000 | query, filters; [kept up to 90 days](https://api-dashboard.search.brave.com/documentation/resources/privacy-notice) | 50 a second |
| [Firecrawl](https://docs.firecrawl.dev/billing) | yes | 1,000 credits a month | 1 credit a page, 1 more for each PDF page | URL, and the page passes through it | free plan: 10 scrapes and 2 crawls a minute |

Only Exa MCP, Context7, DeepWiki and GitHub were tried for real. The services with a key were tested against fake servers that answer as their documentation says, not with a real key.

## Safety

- Only public HTTP(S) addresses: every address of a host is checked, at each redirect too, and then connected to directly. No setting opens this check for private addresses. URLs for Firecrawl pass the same check here first. Firecrawl then resolves the name itself.
- A request has 15 s and 2 MB, 3 redirects, no cookies and no compression; the services' own have their limits in the code.
- A PDF is read in a process of its own, without running its scripts and without rights to the network or other files: 200 pages, 500,000 characters, 15 s, about 400 MB of memory. Several are read one after the other. A damaged or locked one, or one of images only, is named as such.
- Everything from outside is handed on as untrusted data, not instructions. Never include secrets or customer data in a search or URL.
- Firecrawl is asked not to cache pages. LinkedIn, Instagram, TikTok and X are refused there, since it bills them up to 40 credits a page.

## Development

With Node 26.15.1, Pi Roam 1.12 installed globally and a Chromium (Chrome, Playwright's, or `CHROMIUM_BIN`):

~~~sh
npm ci --ignore-scripts
mkdir -p node_modules/@earendil-works
pi=$(npm root -g)/@earendil-works/pi-roam
ln -sfn "$pi" node_modules/@earendil-works/pi-roam
for name in react @types/react @earendil-works/chord @earendil-works/elanor-react; do ln -sfn "$pi/node_modules/$name" "node_modules/$name"; done
npm run check
GIT_CONFIG_GLOBAL=/dev/null npm test
~~~

MIT. Switch wiring, harness test pattern, the keyless Exa idea and the choice of GitHub pages read through its API are adapted from [pi-search](https://github.com/heyhuynhgiabuu/pi-search/tree/8dec5f3be8a1a0d488df70dc344607bd179a1ebe), see LICENSE.pi-search.
