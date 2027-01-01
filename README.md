# Web search

Lets Pi Roam's agents search the web and code, read pages, PDFs and library documentation, and crawl sites.

Install with `pi-roam plugin install git:github.com/minhtri2710/search-roam`, remove with `pi-roam plugin remove git:github.com/minhtri2710/search-roam`.

## Tools

Free and on from the start, without a key or an account:

| Tool | For | Asks |
| --- | --- | --- |
| `beowulf__search__tools__search` | pages on the web; filters by site and day | Exa |
| `beowulf__search__tools__read` | one page, PDF, or GitHub repository, folder, file or commit | the site itself; `api.github.com` for GitHub |
| `beowulf__search__lookup__code` | code examples across repositories and docs | Exa |
| `beowulf__search__lookup__docs` | current documentation of one library | Context7 |
| `beowulf__search__lookup__repo` | how a public GitHub repository works | DeepWiki |

Off until a person turns them on, each billed to a key a person entered:

| Switch in Paid web search | What it does |
| --- | --- |
| Search with your Exa key | every `search` uses the key; only then may a call ask for `deep` |
| Fall back to Parallel, Fall back to Brave | `search` goes on to them, in this order, when the service before is out of allowance or failed. Finding nothing is an answer and never leads to another service |
| Read pages with Firecrawl | `beowulf__search__paid__scrape`: one page in a real browser |
| Crawl sites with Firecrawl | `beowulf__search__paid__crawl`: at most 20 pages, 3 links deep and 120 s; a cancelled or overlong crawl is stopped at Firecrawl too |

`beowulf__search__paid__stored` reads on in what Firecrawl read, free, for an hour. Every search names the service that answered and whether a key paid for it.

## Settings

- **Web search**, **Code and docs lookup** and **Paid web search** have one switch per tool or service. They are at Global; add one in a project to decide differently there. The nearest one decides.
- **Web search keys** is at Global alone and for Pi's owners alone. A key is kept encrypted by Pi's Secrets, is never shown again, and never reaches a session, a prompt, a log or an error. It is not read from files, the environment or a tool's arguments. A key alone changes nothing: its switch has to be on too, and only people can turn that on. Mind one case: switches that are off in a project cover those on at Global, and an agent you made Admin of that project can remove them, as it can any setting there.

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

- Only public HTTP(S) addresses: every address of a host is checked, at each redirect too, and then connected to directly. URLs for Firecrawl pass the same check here first. Firecrawl then resolves the name itself.
- A request has 15 s and 2 MB, 3 redirects, no cookies and no compression; the services' own have their limits in the code.
- A PDF is read in a process of its own, without running its scripts and without rights to the network or other files: 200 pages, 500,000 characters, 15 s, about 400 MB of memory. Several are read one after the other. A damaged or locked one, or one of images only, is named as such.
- Everything from outside is handed on as untrusted data, not instructions. Never include secrets or customer data in a search or URL.
- Firecrawl is asked not to cache pages. LinkedIn, Instagram, TikTok and X are refused there, since it bills them up to 40 credits a page.

## Compared with pi-search

With [pi-search](https://github.com/heyhuynhgiabuu/pi-search/tree/8dec5f3be8a1a0d488df70dc344607bd179a1ebe) at `8dec5f3`:

| pi-search | Here | Different on purpose |
| --- | --- | --- |
| `websearch` | `search` | One query a call: agents call it side by side in code mode. Of the `searchType`s only `auto` and `deep`. Days (`after`, `before`) in place of `recencyFilter`. No `includeContent`: `read` gets a result's page. Parallel is a fallback, not a first choice |
| `codesearch` | `code` | One query a call; always Exa without a key |
| `context7` | `docs` | Takes a library id too, and names other matches |
| `deepwiki` | `repo` | One repository a call |
| `web_fetch` | `read` | No Jina fallback: it would hand the URL to one more service without anyone having chosen it. No `llms.txt` in place of the page asked for. No private GitHub content: a token of `gh` or the environment is not for agents to spend. No URL rewrites and no `ssrf.allowRanges`, which would open the address check |
| `get_fetch_content` | `offset` of `read`; `stored` | `read` is free, so it reads again instead of keeping pages on disk. Only Firecrawl's pages are kept, in memory, for an hour |
| `firecrawl_scrape` | `scrape` | No `timeout` or `onlyMainContent`: always the main content, within 60 s |
| `firecrawl_crawl` | `crawl` | A ceiling on depth too; what was read before the time ran out is kept |
| `~/.pi/pi-search.json`, environment variables | switches and keys in Settings | Keys belong in Pi's Secrets |
| `citations` in a tool's details | `url` of each result | Pi Roam's pages don't read those details |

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
