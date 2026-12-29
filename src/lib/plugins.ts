// Android Agent Plugin System — 100+ integrations the agent operates with the
// user's own API keys (Settings → Plugins). Each plugin is a real REST API
// adapter: actions declare method + path + param placement, the executor
// injects auth and calls the endpoint. Keyless plugins work instantly.
//
// Substitution: any `{{name}}` in paths / headers / bodies is replaced from
// { user params, user's stored key fields } before the request fires.

export interface PluginField {
  name: string;
  label: string;
  placeholder?: string;
  secret?: boolean;
  /** Set when this field can be satisfied by a one-click OAuth connector — the user never pastes a token. */
  connector?: 'google' | 'github';
}

export interface PluginAction {
  id: string;
  name: string;
  description: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Path (relative to baseUrl) or absolute URL. `{{placeholders}}` allowed. */
  path: string;
  /** Force specific params into query/body/path. Default: GET/DELETE → query, POST/PUT/PATCH → JSON body (minus path refs). */
  paramsIn?: Record<string, 'query' | 'body' | 'path'>;
  /** JSON body template (substituted). Overrides default JSON body. */
  bodyTemplate?: string;
  /** Send the body as urlencoded form instead of JSON. */
  formBody?: boolean;
}

export interface PluginDef {
  id: string;
  name: string;
  category: string;
  description: string;
  /** Lucide icon name for the UI. */
  icon: string;
  docsUrl: string;
  baseUrl: string;
  auth:
    | 'none'
    | 'bearer'
    | 'api_key_header'
    | 'api_key_query'
    | 'query_all'
    | 'basic'
    | 'custom';
  authHeaderName?: string;
  authQueryName?: string;
  /** Prefix before the secret in the Authorization header (default "Bearer"; "" allowed). */
  authPrefix?: string;
  /** For auth "custom": fixed headers with {{field}} substitution. */
  authHeaders?: Record<string, string>;
  fields: PluginField[];
  actions: PluginAction[];
  /** OAuth provider whose one-click connection can power this whole plugin (Settings → Plugins → Connected accounts). */
  connector?: 'google' | 'github';
}

const f = (name: string, label: string, placeholder?: string, secret = true): PluginField => ({ name, label, placeholder, secret });
/** Field that a one-click OAuth connector can fill in automatically. */
const fc = (provider: 'google' | 'github', name: string, label: string, placeholder?: string): PluginField => ({ name, label, placeholder, secret: true, connector: provider });

export const PLUGINS: PluginDef[] = [
  // ==================== Dev tools ====================
  {
    id: 'github', name: 'GitHub', category: 'Dev Tools', icon: 'Github',
    description: 'Repos, issues, pull requests, gists, code search and file reads via the GitHub REST API.',
    docsUrl: 'https://docs.github.com/rest', baseUrl: 'https://api.github.com',
    auth: 'bearer', authPrefix: 'token',
    connector: 'github',
    fields: [fc('github', 'token', 'Personal access token', 'ghp_… or github_pat_…')],
    actions: [
      { id: 'me', name: 'Who am I', description: 'The authenticated user', method: 'GET', path: '/user' },
      { id: 'list_repos', name: 'List repositories', description: 'Your repositories', method: 'GET', path: '/user/repos?per_page=20&sort=updated' },
      { id: 'get_repo', name: 'Get repo', description: 'Repo details, stars, language', method: 'GET', path: '/repos/{{owner}}/{{repo}}' },
      { id: 'read_file', name: 'Read file', description: 'Raw file contents (main branch default)', method: 'GET', path: '/repos/{{owner}}/{{repo}}/contents/{{path}}' },
      { id: 'list_issues', name: 'List issues', description: 'Open issues for a repo', method: 'GET', path: '/repos/{{owner}}/{{repo}}/issues?state=open&per_page=15' },
      { id: 'create_issue', name: 'Create issue', description: 'Open a new issue (title, body)', method: 'POST', path: '/repos/{{owner}}/{{repo}}/issues' },
      { id: 'list_prs', name: 'List pull requests', description: 'Open PRs for a repo', method: 'GET', path: '/repos/{{owner}}/{{repo}}/pulls?state=open&per_page=15' },
      { id: 'merge_pr', name: 'Merge PR', description: 'Merge a pull request by number', method: 'PUT', path: '/repos/{{owner}}/{{repo}}/pulls/{{number}}/merge' },
      { id: 'create_gist', name: 'Create gist', description: 'Publish a gist (filename + content)', method: 'POST', path: '/gists', bodyTemplate: '{"public": {{public}}, "files": {"{{filename}}": {"content": "{{content}}"}}}' },
      { id: 'search_code', name: 'Search code', description: 'Search code across GitHub', method: 'GET', path: '/search/code?q={{q}}&per_page=10' },
    ],
  },
  {
    id: 'gitlab', name: 'GitLab', category: 'Dev Tools', icon: 'GitBranch',
    description: 'Projects, issues and merge requests on GitLab.',
    docsUrl: 'https://docs.gitlab.com/ee/api/', baseUrl: 'https://gitlab.com/api/v4',
    auth: 'bearer',
    fields: [f('token', 'Personal access token', 'glpat-…')],
    actions: [
      { id: 'projects', name: 'List projects', description: 'Projects you are a member of', method: 'GET', path: '/projects?membership=true&per_page=15' },
      { id: 'issues', name: 'Project issues', description: 'Issues of one project', method: 'GET', path: '/projects/{{id}}/issues?per_page=15' },
      { id: 'create_issue', name: 'Create issue', description: 'Open an issue (project id, title)', method: 'POST', path: '/projects/{{id}}/issues' },
      { id: 'mrs', name: 'Merge requests', description: 'Open MRs of one project', method: 'GET', path: '/projects/{{id}}/merge_requests?state=opened' },
    ],
  },
  {
    id: 'bitbucket', name: 'Bitbucket', category: 'Dev Tools', icon: 'GitPullRequest',
    description: 'Repositories and pull requests on Bitbucket.',
    docsUrl: 'https://developer.atlassian.com/cloud/bitbucket/rest/', baseUrl: 'https://api.bitbucket.org/2.0',
    auth: 'basic',
    fields: [f('email', 'Username / email', 'your-handle'), f('app_password', 'App password', 'xxxx xxxx xxxx xxxx')],
    actions: [
      { id: 'repos', name: 'List repos', description: 'Repositories in a workspace', method: 'GET', path: '/repositories/{{workspace}}?pagelen=15' },
      { id: 'prs', name: 'Pull requests', description: 'PRs of a repo', method: 'GET', path: '/repositories/{{workspace}}/{{repo_slug}}/pullrequests' },
    ],
  },
  {
    id: 'vercel', name: 'Vercel', category: 'Dev Tools', icon: 'Triangle',
    description: 'Inspect projects, deployments and domains on your Vercel account.',
    docsUrl: 'https://vercel.com/docs/rest-api', baseUrl: 'https://api.vercel.com',
    auth: 'bearer',
    fields: [f('token', 'Access token', 'vcp_…')],
    actions: [
      { id: 'projects', name: 'List projects', description: 'All projects', method: 'GET', path: '/v9/projects?limit=15' },
      { id: 'deployments', name: 'List deployments', description: 'Recent deployments', method: 'GET', path: '/v6/deployments?limit=15' },
      { id: 'domains', name: 'List domains', description: 'Domains on the account', method: 'GET', path: '/v9/projects-domains?limit=15' },
    ],
  },
  {
    id: 'netlify', name: 'Netlify', category: 'Dev Tools', icon: 'Globe',
    description: 'Sites and deploys on Netlify.',
    docsUrl: 'https://docs.netlify.com/api/get-started/', baseUrl: 'https://api.netlify.com/api/v1',
    auth: 'bearer',
    fields: [f('token', 'Personal access token')],
    actions: [
      { id: 'sites', name: 'List sites', description: 'All Netlify sites', method: 'GET', path: '/sites' },
      { id: 'deploys', name: 'Site deploys', description: 'Recent deploys of a site', method: 'GET', path: '/sites/{{site_id}}/deploys' },
    ],
  },
  {
    id: 'cloudflare', name: 'Cloudflare', category: 'Dev Tools', icon: 'Cloud',
    description: 'Zones and DNS records managed in Cloudflare.',
    docsUrl: 'https://developers.cloudflare.com/api/', baseUrl: 'https://api.cloudflare.com/client/v4',
    auth: 'bearer',
    fields: [f('token', 'API token')],
    actions: [
      { id: 'zones', name: 'List zones', description: 'All domains in the account', method: 'GET', path: '/zones?per_page=20' },
      { id: 'dns', name: 'DNS records', description: 'DNS records of a zone', method: 'GET', path: '/zones/{{zone_id}}/dns_records?per_page=30' },
    ],
  },
  {
    id: 'supabase', name: 'Supabase', category: 'Dev Tools', icon: 'Database',
    description: 'Query rows in Supabase tables with the REST endpoint (service role key).',
    docsUrl: 'https://supabase.com/docs/reference/api', baseUrl: 'https://{{project_ref}}.supabase.co/rest/v1',
    auth: 'custom',
    authHeaders: { apikey: '{{service_key}}', Authorization: 'Bearer {{service_key}}' },
    fields: [f('project_ref', 'Project ref', 'abcdefgh.supabase… (just the ref)'), f('service_key', 'Service role key')],
    actions: [
      { id: 'select', name: 'Select rows', description: 'Read rows from a table (table, limit, order)', method: 'GET', path: '/{{table}}?limit={{limit}}' },
      { id: 'count', name: 'Count rows', description: 'Head count of a table', method: 'GET', path: '/{{table}}?select=*' },
    ],
  },
  {
    id: 'npm', name: 'npm', category: 'Dev Tools', icon: 'Package',
    description: 'Package metadata and search on the npm registry — no key needed.',
    docsUrl: 'https://github.com/npm/registry/blob/main/docs/RESOURCES.md', baseUrl: 'https://registry.npmjs.org',
    auth: 'none', fields: [],
    actions: [
      { id: 'package', name: 'Package info', description: 'Versions, deps, dist-tags of a package', method: 'GET', path: '/{{package}}' },
      { id: 'search', name: 'Search packages', description: 'Full-text package search', method: 'GET', path: '/-/v1/search?text={{q}}&size=10' },
    ],
  },
  {
    id: 'pypi', name: 'PyPI', category: 'Dev Tools', icon: 'PackageSearch',
    description: 'Python package metadata from PyPI — no key needed.',
    docsUrl: 'https://warehouse.pypa.io/api-reference/json.html', baseUrl: 'https://pypi.org/pypi',
    auth: 'none', fields: [],
    actions: [
      { id: 'package', name: 'Package info', description: 'Latest release, deps, description', method: 'GET', path: '/{{package}}/json' },
    ],
  },
  {
    id: 'dockerhub', name: 'Docker Hub', category: 'Dev Tools', icon: 'Container',
    description: 'Public image metadata and tags from Docker Hub.',
    docsUrl: 'https://docs.docker.com/docker-hub/api/latest/', baseUrl: 'https://hub.docker.com/v2/repositories',
    auth: 'none', fields: [],
    actions: [
      { id: 'repo', name: 'Repo info', description: 'Pulls, stars, description of an image', method: 'GET', path: '/{{namespace}}/{{repository}}/' },
      { id: 'tags', name: 'Image tags', description: 'Available tags of an image', method: 'GET', path: '/{{namespace}}/{{repository}}/tags?page_size=15' },
    ],
  },
  {
    id: 'sentry', name: 'Sentry', category: 'Dev Tools', icon: 'Bug',
    description: 'Projects and error issues from Sentry.',
    docsUrl: 'https://docs.sentry.io/api/', baseUrl: 'https://sentry.io/api/0',
    auth: 'bearer',
    fields: [f('token', 'Auth token')],
    actions: [
      { id: 'projects', name: 'List projects', description: 'Projects of an organization', method: 'GET', path: '/organizations/{{org}}/projects/' },
      { id: 'issues', name: 'Unresolved issues', description: 'Latest error issues of an org', method: 'GET', path: '/organizations/{{org}}/issues/?query=&statsPeriod=24h&sort=frequency' },
    ],
  },
  {
    id: 'linear', name: 'Linear', category: 'Dev Tools', icon: 'ListChecks',
    description: 'Issues and teams in Linear (GraphQL).',
    docsUrl: 'https://developers.linear.app/docs', baseUrl: 'https://api.linear.app/graphql',
    auth: 'bearer',
    fields: [f('token', 'API key', 'lin_api_…')],
    actions: [
      { id: 'issues', name: 'My issues', description: 'Active issues assigned to you', method: 'POST', path: '/', bodyTemplate: '{"query": "{ issues(first: 10, filter: { assignee: { isMe: { eq: true } }, state: { type: { nin: [\\"completed\\", \\"canceled\\"] } } }) { nodes { title identifier state { name } } } }"}' },
      { id: 'teams', name: 'Teams', description: 'All teams in the workspace', method: 'POST', path: '/', bodyTemplate: '{"query": "{ teams { nodes { id name key } } }"}' },
    ],
  },
  {
    id: 'jira', name: 'Jira', category: 'Dev Tools', icon: 'KanbanSquare',
    description: 'JQL search and issue reads on your Jira cloud site.',
    docsUrl: 'https://developer.atlassian.com/cloud/jira/platform/rest/v3/', baseUrl: 'https://{{site}}.atlassian.net/rest/api/3',
    auth: 'basic',
    fields: [f('site', 'Site subdomain', 'yourco (yourco.atlassian.net)', false), f('email', 'Account email'), f('api_token', 'API token')],
    actions: [
      { id: 'search', name: 'JQL search', description: 'Search issues with JQL', method: 'GET', path: '/search?jql={{jql}}&maxResults=10' },
      { id: 'issue', name: 'Get issue', description: 'One issue by key', method: 'GET', path: '/issue/{{key}}' },
    ],
  },
  {
    id: 'trello', name: 'Trello', category: 'Dev Tools', icon: 'SquareKanban',
    description: 'Boards, lists and cards on Trello.',
    docsUrl: 'https://developer.atlassian.com/cloud/trello/rest/', baseUrl: 'https://api.trello.com/1',
    auth: 'query_all',
    fields: [f('key', 'API key'), f('token', 'User token')],
    actions: [
      { id: 'boards', name: 'My boards', description: 'Boards you belong to', method: 'GET', path: '/members/me/boards' },
      { id: 'cards', name: 'List cards', description: 'Cards of a list', method: 'GET', path: '/lists/{{list_id}}/cards' },
      { id: 'create_card', name: 'Create card', description: 'Add a card to a list', method: 'POST', path: '/cards' },
    ],
  },
  {
    id: 'asana', name: 'Asana', category: 'Dev Tools', icon: 'ListTodo',
    description: 'Projects and tasks in Asana.',
    docsUrl: 'https://developers.asana.com/reference', baseUrl: 'https://app.asana.com/api/1.0',
    auth: 'bearer',
    fields: [f('token', 'Personal access token')],
    actions: [
      { id: 'tasks', name: 'Project tasks', description: 'Tasks in a project', method: 'GET', path: '/tasks?project={{project_gid}}&limit=15' },
      { id: 'create_task', name: 'Create task', description: 'Add a task (name, project)', method: 'POST', path: '/tasks' },
    ],
  },
  {
    id: 'notion', name: 'Notion', category: 'Dev Tools', icon: 'NotebookPen',
    description: 'Search pages, query databases and create pages in Notion.',
    docsUrl: 'https://developers.notion.com/reference', baseUrl: 'https://api.notion.com/v1',
    auth: 'custom',
    authHeaders: { Authorization: 'Bearer {{token}}', 'Notion-Version': '2022-06-28' },
    fields: [f('token', 'Internal integration token', 'ntn_…')],
    actions: [
      { id: 'search', name: 'Search pages', description: 'Search all shared pages/databases', method: 'POST', path: '/search', bodyTemplate: '{"query": "{{query}}", "page_size": 10}' },
      { id: 'query_db', name: 'Query database', description: 'Rows of a database', method: 'POST', path: '/databases/{{database_id}}/query', bodyTemplate: '{"page_size": 10}' },
      { id: 'create_page', name: 'Create page', description: 'Create a page in a database (title in properties.title.title.0.text.content)', method: 'POST', path: '/pages', bodyTemplate: '{"parent": {"database_id": "{{database_id}}"}, "properties": {"title": {"title": [{"text": {"content": "{{title}}"}}]}}}' },
    ],
  },
  {
    id: 'airtable', name: 'Airtable', category: 'Dev Tools', icon: 'Table2',
    description: 'Read and create records in Airtable bases.',
    docsUrl: 'https://airtable.com/developers/web/api/introduction', baseUrl: 'https://api.airtable.com/v0',
    auth: 'bearer',
    fields: [f('token', 'Personal access token', 'pat…')],
    actions: [
      { id: 'list_records', name: 'List records', description: 'Records of a table', method: 'GET', path: '/{{base_id}}/{{table_name}}?maxRecords=15' },
      { id: 'create_record', name: 'Create record', description: 'Insert a record (fields JSON)', method: 'POST', path: '/{{base_id}}/{{table_name}}', paramsIn: { base_id: 'path', table_name: 'path' } },
    ],
  },
  {
    id: 'todoist', name: 'Todoist', category: 'Dev Tools', icon: 'CheckCircle2',
    description: 'Tasks and projects in Todoist.',
    docsUrl: 'https://developer.todoist.com/rest/v2/', baseUrl: 'https://api.todoist.com/rest/v2',
    auth: 'bearer',
    fields: [f('token', 'API token')],
    actions: [
      { id: 'tasks', name: 'Active tasks', description: 'Your open tasks', method: 'GET', path: '/tasks' },
      { id: 'add_task', name: 'Add task', description: 'Create a task (content, due string)', method: 'POST', path: '/tasks' },
      { id: 'projects', name: 'Projects', description: 'All projects', method: 'GET', path: '/projects' },
    ],
  },
  {
    id: 'clickup', name: 'ClickUp', category: 'Dev Tools', icon: 'SquareCheck',
    description: 'Tasks and lists in ClickUp.',
    docsUrl: 'https://docs.developers.clickup.com/', baseUrl: 'https://api.clickup.com/api/v2',
    auth: 'bearer',
    fields: [f('token', 'Personal token')],
    actions: [
      { id: 'tasks', name: 'List tasks', description: 'Tasks in a list', method: 'GET', path: '/list/{{list_id}}/task' },
      { id: 'create_task', name: 'Create task', description: 'Add a task to a list', method: 'POST', path: '/list/{{list_id}}/task' },
    ],
  },

  // ==================== Communication ====================
  {
    id: 'gmail', name: 'Gmail', category: 'Communication', icon: 'Mail',
    description: 'Read, search and send Gmail — one-click connect (no token to paste).',
    docsUrl: 'https://developers.google.com/gmail/api/reference/rest', baseUrl: 'https://gmail.googleapis.com',
    auth: 'bearer',
    connector: 'google',
    fields: [fc('google', 'access_token', 'OAuth access token', 'ya29.…')],
    actions: [
      { id: 'list', name: 'List messages', description: 'Latest messages in your inbox', method: 'GET', path: '/gmail/v1/users/me/messages?maxResults=10' },
      { id: 'get', name: 'Read message', description: 'Full message by id', method: 'GET', path: '/gmail/v1/users/me/messages/{{id}}' },
      { id: 'search', name: 'Search mail', description: 'Gmail search (q syntax)', method: 'GET', path: '/gmail/v1/users/me/messages?q={{q}}&maxResults=10' },
      { id: 'send', name: 'Send email', description: 'Send via raw RFC822 (agent base64s it with run_javascript)', method: 'POST', path: '/gmail/v1/users/me/messages/send', bodyTemplate: '{"raw": "{{raw_base64}}"}' },
      { id: 'labels', name: 'List labels', description: 'All labels (inbox, sent, user labels) with counts', method: 'GET', path: 'https://gmail.googleapis.com/gmail/v1/users/me/labels' },
    ],
  },
  {
    id: 'slack', name: 'Slack', category: 'Communication', icon: 'Slack',
    description: 'Post messages, read channels and history in Slack.',
    docsUrl: 'https://api.slack.com/methods', baseUrl: 'https://slack.com/api',
    auth: 'bearer',
    fields: [f('token', 'Bot user OAuth token', 'xoxb-…')],
    actions: [
      { id: 'post', name: 'Post message', description: 'Send a message to a channel', method: 'POST', path: '/chat.postMessage', bodyTemplate: '{"channel": "{{channel}}", "text": "{{text}}"}' },
      { id: 'channels', name: 'List channels', description: 'Channels the bot can see', method: 'GET', path: '/conversations.list?limit=20' },
      { id: 'history', name: 'Channel history', description: 'Recent messages of a channel', method: 'GET', path: '/conversations.history?channel={{channel}}&limit=15' },
      { id: 'users', name: 'List users', description: 'Workspace members', method: 'GET', path: '/users.list?limit=20' },
    ],
  },
  {
    id: 'discord', name: 'Discord', category: 'Communication', icon: 'MessageSquare',
    description: 'Send messages and read channels with a Discord bot token.',
    docsUrl: 'https://discord.com/developers/docs/reference', baseUrl: 'https://discord.com/api/v10',
    auth: 'custom',
    authHeaders: { Authorization: 'Bot {{bot_token}}' },
    fields: [f('bot_token', 'Bot token')],
    actions: [
      { id: 'send', name: 'Send message', description: 'Post to a channel', method: 'POST', path: '/channels/{{channel_id}}/messages', bodyTemplate: '{"content": "{{content}}"}' },
      { id: 'me', name: 'Bot identity', description: 'Which user the bot is', method: 'GET', path: '/users/@me' },
      { id: 'history', name: 'Channel history', description: 'Recent messages of a channel', method: 'GET', path: '/channels/{{channel_id}}/messages?limit=15' },
    ],
  },
  {
    id: 'telegram', name: 'Telegram', category: 'Communication', icon: 'Send',
    description: 'Send Telegram messages via your bot token.',
    docsUrl: 'https://core.telegram.org/bots/api', baseUrl: 'https://api.telegram.org',
    auth: 'none',
    fields: [f('token', 'Bot token', '123456:ABC-…')],
    actions: [
      { id: 'send', name: 'Send message', description: 'Message a chat by id', method: 'POST', path: '/bot{{token}}/sendMessage', paramsIn: { token: 'body' }, bodyTemplate: '{"chat_id": "{{chat_id}}", "text": "{{text}}"}' },
      { id: 'me', name: 'Bot identity', description: 'getMe', method: 'GET', path: '/bot{{token}}/getMe' },
      { id: 'updates', name: 'Recent updates', description: 'Latest incoming messages', method: 'GET', path: '/bot{{token}}/getUpdates?limit=10' },
    ],
  },
  {
    id: 'twilio', name: 'Twilio', category: 'Communication', icon: 'Phone',
    description: 'Send SMS/WhatsApp messages via Twilio.',
    docsUrl: 'https://www.twilio.com/docs/sms/api', baseUrl: 'https://api.twilio.com/2010-04-01',
    auth: 'basic',
    fields: [f('account_sid', 'Account SID', 'AC…', false), f('auth_token', 'Auth token')],
    actions: [
      { id: 'send_sms', name: 'Send SMS', description: 'Text a number', method: 'POST', path: '/Accounts/{{account_sid}}/Messages.json', formBody: true },
      { id: 'messages', name: 'Message log', description: 'Recent messages', method: 'GET', path: '/Accounts/{{account_sid}}/Messages.json?PageSize=15' },
    ],
  },
  {
    id: 'sendgrid', name: 'SendGrid', category: 'Communication', icon: 'MailPlus',
    description: 'Transactional email via SendGrid.',
    docsUrl: 'https://docs.sendgrid.com/api-reference', baseUrl: 'https://api.sendgrid.com/v3',
    auth: 'bearer',
    fields: [f('token', 'API key', 'SG.…')],
    actions: [
      { id: 'send', name: 'Send email', description: 'Send to one recipient', method: 'POST', path: '/mail/send', bodyTemplate: '{"personalizations": [{"to": [{"email": "{{to}}"}]}], "from": {"email": "{{from}}"}, "subject": "{{subject}}", "content": [{"type": "text/plain", "value": "{{text}}"}]}' },
      { id: 'contacts', name: 'Marketing contacts', description: 'List contacts', method: 'GET', path: '/marketing/contacts?page_size=15' },
    ],
  },
  {
    id: 'mailgun', name: 'Mailgun', category: 'Communication', icon: 'MailCheck',
    description: 'Send and log emails via Mailgun.',
    docsUrl: 'https://documentation.mailgun.com/docs/mailgun/api-reference/', baseUrl: 'https://api.mailgun.net/v3',
    auth: 'basic',
    fields: [f('domain', 'Sending domain', 'mg.yourco.com', false), f('api_key', 'API key', '…-key')],
    actions: [
      { id: 'send', name: 'Send email', description: 'Send via your domain', method: 'POST', path: '/{{domain}}/messages', formBody: true },
      { id: 'events', name: 'Event log', description: 'Recent sending events', method: 'GET', path: '/{{domain}}/events?limit=15' },
    ],
  },
  {
    id: 'zoom', name: 'Zoom', category: 'Communication', icon: 'Video',
    description: 'List and create Zoom meetings.',
    docsUrl: 'https://developers.zoom.us/docs/api/', baseUrl: 'https://api.zoom.us/v2',
    auth: 'bearer',
    fields: [f('token', 'OAuth/ZuJ access token')],
    actions: [
      { id: 'meetings', name: 'My meetings', description: 'Upcoming meetings', method: 'GET', path: '/users/me/meetings?type=scheduled&page_size=15' },
      { id: 'create', name: 'Create meeting', description: 'Schedule a meeting (topic, start_time)', method: 'POST', path: '/users/me/meetings' },
    ],
  },

  // ==================== Social ====================
  {
    id: 'twitter_x', name: 'X (Twitter)', category: 'Social', icon: 'Twitter',
    description: 'Post tweets, search recent tweets and look up your account.',
    docsUrl: 'https://docs.x.com/x-api', baseUrl: 'https://api.twitter.com/2',
    auth: 'bearer',
    fields: [f('token', 'Bearer token', 'AAAA…')],
    actions: [
      { id: 'me', name: 'Who am I', description: 'Authenticated user', method: 'GET', path: '/users/me' },
      { id: 'tweet', name: 'Post tweet', description: 'Publish a tweet (max 280 chars)', method: 'POST', path: '/tweets', bodyTemplate: '{"text": "{{text}}"}' },
      { id: 'search', name: 'Search tweets', description: 'Recent tweets matching a query', method: 'GET', path: '/tweets/search/recent?query={{q}}&max_results=10' },
    ],
  },
  {
    id: 'reddit', name: 'Reddit', category: 'Social', icon: 'MessageCircle',
    description: 'Read hot posts and search Reddit — public endpoints, no key needed.',
    docsUrl: 'https://www.reddit.com/dev/api/', baseUrl: 'https://www.reddit.com',
    auth: 'none', fields: [],
    actions: [
      { id: 'hot', name: 'Subreddit hot', description: 'Hot posts of a subreddit', method: 'GET', path: '/r/{{subreddit}}/hot.json?limit=10' },
      { id: 'search', name: 'Search posts', description: 'Search all of Reddit', method: 'GET', path: '/search.json?q={{q}}&limit=10&sort=new' },
      { id: 'frontpage', name: 'Front page', description: 'What is hot right now', method: 'GET', path: '/hot.json?limit=10' },
    ],
  },
  {
    id: 'youtube_data', name: 'YouTube Data', category: 'Social', icon: 'Youtube',
    description: 'Search videos, channels and stats with the YouTube Data API.',
    docsUrl: 'https://developers.google.com/youtube/v3', baseUrl: 'https://www.googleapis.com/youtube/v3',
    auth: 'api_key_query', authQueryName: 'key',
    fields: [f('key', 'API key', 'AIza…')],
    actions: [
      { id: 'search', name: 'Search videos', description: 'Find videos by query', method: 'GET', path: '/search?part=snippet&q={{q}}&maxResults=8&type=video' },
      { id: 'video', name: 'Video details', description: 'Stats of one video', method: 'GET', path: '/videos?part=snippet,statistics&id={{video_id}}' },
      { id: 'channel', name: 'Channel info', description: 'Channel by handle', method: 'GET', path: '/channels?part=snippet,statistics&forHandle={{handle}}' },
    ],
  },
  {
    id: 'linkedin', name: 'LinkedIn', category: 'Social', icon: 'Linkedin',
    description: 'Profile info and posting on LinkedIn.',
    docsUrl: 'https://learn.microsoft.com/en-us/linkedin/', baseUrl: 'https://api.linkedin.com/v2',
    auth: 'bearer',
    fields: [f('token', 'OAuth access token')],
    actions: [
      { id: 'me', name: 'My profile', description: 'Your LinkedIn identity', method: 'GET', path: '/me' },
      { id: 'posts', name: 'My posts', description: 'Recent posts (ugcPosts by author urn)', method: 'GET', path: '/ugcPosts?q=author&author={{author_urn}}&count=10' },
    ],
  },
  {
    id: 'instagram', name: 'Instagram', category: 'Social', icon: 'Instagram',
    description: 'Media and insights for Instagram professional accounts.',
    docsUrl: 'https://developers.facebook.com/docs/instagram-platform', baseUrl: 'https://graph.facebook.com/v19.0',
    auth: 'bearer',
    fields: [f('token', 'Access token'), f('ig_user_id', 'IG user id')],
    actions: [
      { id: 'media', name: 'Recent media', description: 'Latest posts of the account', method: 'GET', path: '/{{ig_user_id}}/media?fields=id,caption,media_type,permalink,timestamp&limit=10' },
      { id: 'profile', name: 'Profile', description: 'Account metadata', method: 'GET', path: '/{{ig_user_id}}?fields=username,followers_count,media_count' },
    ],
  },
  {
    id: 'mastodon', name: 'Mastodon', category: 'Social', icon: 'AtSign',
    description: 'Post and read timelines on any Mastodon instance.',
    docsUrl: 'https://docs.joinmastodon.org/api/', baseUrl: 'https://{{instance}}/api/v1',
    auth: 'bearer',
    fields: [f('instance', 'Instance', 'mastodon.social', false), f('token', 'Access token')],
    actions: [
      { id: 'post', name: 'Post status', description: 'Toot (max 500 chars)', method: 'POST', path: '/statuses', paramsIn: { instance: 'path' }, bodyTemplate: '{"status": "{{status}}"}' },
      { id: 'home', name: 'Home timeline', description: 'Latest home feed', method: 'GET', path: '/timelines/home?limit=15', paramsIn: { instance: 'path' } },
      { id: 'verify', name: 'Verify account', description: 'Which account this token is', method: 'GET', path: '/accounts/verify_credentials', paramsIn: { instance: 'path' } },
    ],
  },
  {
    id: 'bluesky', name: 'Bluesky', category: 'Social', icon: 'CloudUpload',
    description: 'Post skeets and read your feed on Bluesky (AT Protocol).',
    docsUrl: 'https://docs.bsky.app/docs/api/', baseUrl: 'https://bsky.social/xrpc',
    auth: 'bearer',
    fields: [f('token', 'Access JWT from createSession')],
    actions: [
      { id: 'session', name: 'Create session', description: 'Exchange handle + app password for a token', method: 'POST', path: '/com.atproto.server.createSession', bodyTemplate: '{"identifier": "{{handle}}", "password": "{{app_password}}"}' },
      { id: 'post', name: 'Post skeet', description: 'Create a post', method: 'POST', path: '/com.atproto.repo.createRecord', bodyTemplate: '{"repo": "{{handle}}", "collection": "app.bsky.feed.post", "record": {"text": "{{text}}", "createdAt": "{{now_iso}}"}}' },
    ],
  },
  {
    id: 'spotify', name: 'Spotify', category: 'Social', icon: 'Music2',
    description: 'Search tracks, see your top music and control playback.',
    docsUrl: 'https://developer.spotify.com/documentation/web-api', baseUrl: 'https://api.spotify.com/v1',
    auth: 'bearer',
    fields: [f('token', 'OAuth access token')],
    actions: [
      { id: 'me', name: 'My profile', description: 'Current user', method: 'GET', path: '/me' },
      { id: 'search', name: 'Search', description: 'Search tracks/artists/albums', method: 'GET', path: '/search?q={{q}}&type=track,artist&limit=10' },
      { id: 'top', name: 'Top tracks', description: 'Your most-played tracks', method: 'GET', path: '/me/top/tracks?limit=10' },
      { id: 'play', name: 'Start playback', description: 'Play a track/playlist on your active device', method: 'PUT', path: '/me/player/play', bodyTemplate: '{"uris": ["spotify:track:{{track_id}}"]}' },
    ],
  },

  // ==================== Payments & business ====================
  {
    id: 'stripe', name: 'Stripe', category: 'Business', icon: 'CreditCard',
    description: 'Balances, customers and charges from Stripe.',
    docsUrl: 'https://docs.stripe.com/api', baseUrl: 'https://api.stripe.com/v1',
    auth: 'bearer',
    fields: [f('key', 'Secret key', 'sk_live_… / sk_test_…')],
    actions: [
      { id: 'balance', name: 'Balance', description: 'Available + pending balance', method: 'GET', path: '/balance' },
      { id: 'customers', name: 'List customers', description: 'Recent customers', method: 'GET', path: '/customers?limit=15' },
      { id: 'charges', name: 'Recent charges', description: 'Latest payments', method: 'GET', path: '/charges?limit=15' },
      { id: 'payment_intents', name: 'Payment intents', description: 'Recent intents', method: 'GET', path: '/payment_intents?limit=15' },
    ],
  },
  {
    id: 'shopify', name: 'Shopify', category: 'Business', icon: 'ShoppingBag',
    description: 'Products and orders from your Shopify store.',
    docsUrl: 'https://shopify.dev/docs/api/admin-rest', baseUrl: 'https://{{shop}}.myshopify.com/admin/api/2024-07',
    auth: 'custom',
    authHeaders: { 'X-Shopify-Access-Token': '{{access_token}}' },
    fields: [f('shop', 'Shop subdomain', 'yourco (yourco.myshopify.com)', false), f('access_token', 'Admin API access token')],
    actions: [
      { id: 'products', name: 'List products', description: 'Catalog products', method: 'GET', path: '/products.json?limit=15', paramsIn: { shop: 'path' } },
      { id: 'orders', name: 'Recent orders', description: 'Latest orders + totals', method: 'GET', path: '/orders.json?status=any&limit=15', paramsIn: { shop: 'path' } },
      { id: 'shop', name: 'Shop info', description: 'Store metadata', method: 'GET', path: '/shop.json', paramsIn: { shop: 'path' } },
    ],
  },
  {
    id: 'hubspot', name: 'HubSpot', category: 'Business', icon: 'Users',
    description: 'Contacts, companies and deals in HubSpot CRM.',
    docsUrl: 'https://developers.hubspot.com/docs/api/overview', baseUrl: 'https://api.hubapi.com',
    auth: 'bearer',
    fields: [f('token', 'Private app token', 'pat-na1-…')],
    actions: [
      { id: 'contacts', name: 'List contacts', description: 'CRM contacts', method: 'GET', path: '/crm/v3/objects/contacts?limit=15' },
      { id: 'deals', name: 'List deals', description: 'CRM deals', method: 'GET', path: '/crm/v3/objects/deals?limit=15' },
      { id: 'create_contact', name: 'Create contact', description: 'Add a contact by email', method: 'POST', path: '/crm/v3/objects/contacts', bodyTemplate: '{"properties": {"email": "{{email}}", "firstname": "{{first_name}}", "lastname": "{{last_name}}"}}' },
    ],
  },
  {
    id: 'zendesk', name: 'Zendesk', category: 'Business', icon: 'LifeBuoy',
    description: 'Tickets from your Zendesk support desk.',
    docsUrl: 'https://developer.zendesk.com/api-reference/', baseUrl: 'https://{{subdomain}}.zendesk.com/api/v2',
    auth: 'basic',
    fields: [f('subdomain', 'Subdomain', 'yourco', false), f('email', 'Agent email', '', false), f('token', 'API token')],
    actions: [
      { id: 'tickets', name: 'Recent tickets', description: 'Latest tickets', method: 'GET', path: '/tickets.json?per_page=15', paramsIn: { subdomain: 'path' } },
      { id: 'search', name: 'Search tickets', description: 'Search by query', method: 'GET', path: '/search.json?query={{q}}&per_page=10', paramsIn: { subdomain: 'path' } },
    ],
  },
  {
    id: 'calendly', name: 'Calendly', category: 'Business', icon: 'CalendarClock',
    description: 'Your Calendly profile and scheduled events.',
    docsUrl: 'https://developer.calendly.com/api-docs/', baseUrl: 'https://api.calendly.com',
    auth: 'bearer',
    fields: [f('token', 'Personal access token')],
    actions: [
      { id: 'me', name: 'Current user', description: 'Your Calendly user', method: 'GET', path: '/users/me' },
      { id: 'events', name: 'Scheduled events', description: 'Upcoming events (needs user uri)', method: 'GET', path: '/scheduled_events?user={{user_uri}}&count=15' },
    ],
  },
  {
    id: 'xero', name: 'Xero', category: 'Business', icon: 'BookOpen',
    description: 'Invoices and contacts from Xero accounting.',
    docsUrl: 'https://developer.xero.com/documentation/api/accounting/overview', baseUrl: 'https://api.xero.com/api.xro/2.0',
    auth: 'bearer',
    fields: [f('token', 'Access token')],
    actions: [
      { id: 'invoices', name: 'Invoices', description: 'Recent invoices', method: 'GET', path: '/Invoices?page=1' },
      { id: 'contacts', name: 'Contacts', description: 'Contact list', method: 'GET', path: '/Contacts?page=1' },
    ],
  },

  // ==================== Data & AI ====================
  {
    id: 'openai', name: 'OpenAI', category: 'AI & Data', icon: 'Brain',
    description: 'Call GPT models, list models and manage embeddings with your OpenAI key.',
    docsUrl: 'https://platform.openai.com/docs/api-reference', baseUrl: 'https://api.openai.com/v1',
    auth: 'bearer',
    fields: [f('key', 'API key', 'sk-…')],
    actions: [
      { id: 'models', name: 'List models', description: 'Models available to the key', method: 'GET', path: '/models' },
      { id: 'chat', name: 'Chat completion', description: 'Ask a GPT model (model, prompt)', method: 'POST', path: '/chat/completions', bodyTemplate: '{"model": "{{model}}", "messages": [{"role": "user", "content": "{{prompt}}"}], "max_tokens": 1000}' },
      { id: 'embed', name: 'Embed text', description: 'Vectorize text (model text-embedding-3-small)', method: 'POST', path: '/embeddings', bodyTemplate: '{"model": "{{model}}", "input": "{{input}}"}' },
    ],
  },
  {
    id: 'anthropic', name: 'Anthropic', category: 'AI & Data', icon: 'Sparkle',
    description: 'Call Claude models with your Anthropic key.',
    docsUrl: 'https://docs.anthropic.com/en/api', baseUrl: 'https://api.anthropic.com/v1',
    auth: 'custom',
    authHeaders: { 'x-api-key': '{{key}}', 'anthropic-version': '2023-06-01' },
    fields: [f('key', 'API key', 'sk-ant-…')],
    actions: [
      { id: 'messages', name: 'Messages', description: 'Ask a Claude model (model, prompt)', method: 'POST', path: '/messages', bodyTemplate: '{"model": "{{model}}", "max_tokens": 1024, "messages": [{"role": "user", "content": "{{prompt}}"}]}' },
    ],
  },
  {
    id: 'openrouter', name: 'OpenRouter', category: 'AI & Data', icon: 'Waypoints',
    description: 'One key, hundreds of models (GPT, Claude, Llama, Mistral…).',
    docsUrl: 'https://openrouter.ai/docs', baseUrl: 'https://openrouter.ai/api/v1',
    auth: 'bearer',
    fields: [f('key', 'API key', 'sk-or-v1-…')],
    actions: [
      { id: 'models', name: 'List models', description: 'All routed models + pricing', method: 'GET', path: '/models' },
      { id: 'chat', name: 'Chat completion', description: 'Ask any routed model (model, prompt)', method: 'POST', path: '/chat/completions', bodyTemplate: '{"model": "{{model}}", "messages": [{"role": "user", "content": "{{prompt}}"}]}' },
    ],
  },
  {
    id: 'groq', name: 'Groq', category: 'AI & Data', icon: 'Zap',
    description: 'Ultra-fast Llama/Mixtral inference on Groq.',
    docsUrl: 'https://console.groq.com/docs/api-reference', baseUrl: 'https://api.groq.com/openai/v1',
    auth: 'bearer',
    fields: [f('key', 'API key', 'gsk_…')],
    actions: [
      { id: 'models', name: 'List models', description: 'Models on Groq', method: 'GET', path: '/models' },
      { id: 'chat', name: 'Chat completion', description: 'Ask a Groq model (model, prompt)', method: 'POST', path: '/chat/completions', bodyTemplate: '{"model": "{{model}}", "messages": [{"role": "user", "content": "{{prompt}}"}]}' },
    ],
  },
  {
    id: 'perplexity', name: 'Perplexity', category: 'AI & Data', icon: 'Search',
    description: 'Web-grounded LLM answers via Perplexity Sonar.',
    docsUrl: 'https://docs.perplexity.ai/', baseUrl: 'https://api.perplexity.ai',
    auth: 'bearer',
    fields: [f('key', 'API key', 'pplx-…')],
    actions: [
      { id: 'chat', name: 'Ask Sonar', description: 'Cited answer to a question (model sonar)', method: 'POST', path: '/chat/completions', bodyTemplate: '{"model": "{{model}}", "messages": [{"role": "user", "content": "{{prompt}}"}]}' },
    ],
  },
  {
    id: 'replicate', name: 'Replicate', category: 'AI & Data', icon: 'Boxes',
    description: 'Run open-source image/video/audio models on Replicate.',
    docsUrl: 'https://replicate.com/docs/reference/http', baseUrl: 'https://api.replicate.com/v1',
    auth: 'bearer',
    fields: [f('token', 'API token', 'r8_…')],
    actions: [
      { id: 'models', name: 'My collections', description: 'Models you can run', method: 'GET', path: '/collections' },
      { id: 'prediction', name: 'Get prediction', description: 'Status/output of a prediction', method: 'GET', path: '/predictions/{{id}}' },
    ],
  },
  {
    id: 'huggingface', name: 'Hugging Face', category: 'AI & Data', icon: 'Library',
    description: 'Search models/datasets and check your HF identity.',
    docsUrl: 'https://huggingface.co/docs/api-inference/index', baseUrl: 'https://huggingface.co/api',
    auth: 'bearer',
    fields: [f('token', 'Access token', 'hf_…')],
    actions: [
      { id: 'models', name: 'Search models', description: 'Find models by keyword', method: 'GET', path: '/models?search={{q}}&limit=15' },
      { id: 'datasets', name: 'Search datasets', description: 'Find datasets', method: 'GET', path: '/datasets?search={{q}}&limit=15' },
      { id: 'me', name: 'Who am I', description: 'Token identity', method: 'GET', path: '/whoami-v2' },
    ],
  },
  {
    id: 'elevenlabs', name: 'ElevenLabs', category: 'AI & Data', icon: 'AudioLines',
    description: 'Voice list and history from ElevenLabs (TTS requests go through their docs).',
    docsUrl: 'https://elevenlabs.io/docs/api-reference', baseUrl: 'https://api.elevenlabs.io/v1',
    auth: 'api_key_header', authHeaderName: 'xi-api-key',
    fields: [f('key', 'API key')],
    actions: [
      { id: 'voices', name: 'List voices', description: 'Your available voices', method: 'GET', path: '/voices' },
      { id: 'models', name: 'List models', description: 'Available TTS models', method: 'GET', path: '/models' },
      { id: 'history', name: 'Generation history', description: 'Recent audio generations', method: 'GET', path: '/history?page_size=15' },
    ],
  },
  {
    id: 'deepl', name: 'DeepL', category: 'AI & Data', icon: 'Languages',
    description: 'Best-in-class translation via DeepL.',
    docsUrl: 'https://developers.deepl.com/api-reference', baseUrl: 'https://api-free.deepl.com/v2',
    auth: 'api_key_header', authHeaderName: 'DeepL-Auth-Key',
    fields: [f('key', 'API key', '…:fx for free plan')],
    actions: [
      { id: 'translate', name: 'Translate', description: 'Translate text to a target language', method: 'POST', path: '/translate', bodyTemplate: '{"text": ["{{text}}"], "target_lang": "{{target_lang}}"}' },
      { id: 'usage', name: 'Usage', description: 'Characters used this period', method: 'GET', path: '/usage' },
    ],
  },
  {
    id: 'assemblyai', name: 'AssemblyAI', category: 'AI & Data', icon: 'Mic',
    description: 'Speech-to-text transcriptions and their status.',
    docsUrl: 'https://www.assemblyai.com/docs', baseUrl: 'https://api.assemblyai.com/v2',
    auth: 'api_key_header', authHeaderName: 'authorization',
    fields: [f('key', 'API key')],
    actions: [
      { id: 'list', name: 'List transcripts', description: 'Recent transcriptions', method: 'GET', path: '/transcripts?limit=15' },
      { id: 'get', name: 'Get transcript', description: 'Status/text of one transcript', method: 'GET', path: '/transcripts/{{id}}' },
    ],
  },

  // ==================== Weather, geo & maps ====================
  {
    id: 'open_meteo', name: 'Open-Meteo', category: 'Weather & Maps', icon: 'CloudSun',
    description: 'Global weather forecasts and geocoding — completely keyless.',
    docsUrl: 'https://open-meteo.com/en/docs', baseUrl: 'https://api.open-meteo.com/v1',
    auth: 'none', fields: [],
    actions: [
      { id: 'forecast', name: 'Forecast', description: 'Hourly + daily weather for coordinates', method: 'GET', path: '/forecast?latitude={{lat}}&longitude={{lon}}&current_weather=true&hourly=temperature_2m,precipitation_probability&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=auto&forecast_days=5' },
      { id: 'geocode', name: 'Geocode', description: 'Find coordinates of a place', method: 'GET', path: 'https://geocoding-api.open-meteo.com/v1/search?name={{name}}&count=5' },
    ],
  },
  {
    id: 'openweathermap', name: 'OpenWeather', category: 'Weather & Maps', icon: 'Thermometer',
    description: 'Current conditions and 5-day forecasts worldwide.',
    docsUrl: 'https://openweathermap.org/api', baseUrl: 'https://api.openweathermap.org/data/2.5',
    auth: 'api_key_query', authQueryName: 'appid',
    fields: [f('key', 'API key')],
    actions: [
      { id: 'weather', name: 'Current weather', description: 'By city name', method: 'GET', path: '/weather?q={{q}}&units=metric' },
      { id: 'forecast', name: '5-day forecast', description: '3-hourly forecast', method: 'GET', path: '/forecast?q={{q}}&units=metric' },
    ],
  },
  {
    id: 'google_maps', name: 'Google Maps', category: 'Weather & Maps', icon: 'MapPin',
    description: 'Geocoding, directions and places via Google Maps Platform.',
    docsUrl: 'https://developers.google.com/maps/documentation', baseUrl: 'https://maps.googleapis.com/maps/api',
    auth: 'api_key_query', authQueryName: 'key',
    fields: [f('key', 'API key', 'AIza…')],
    actions: [
      { id: 'geocode', name: 'Geocode', description: 'Address → coordinates', method: 'GET', path: '/geocode/json?address={{address}}' },
      { id: 'directions', name: 'Directions', description: 'Route between two points', method: 'GET', path: '/directions/json?origin={{origin}}&destination={{destination}}' },
      { id: 'places', name: 'Find place', description: 'Search a place by name', method: 'GET', path: '/place/findplacefromtext/json?input={{q}}&inputtype=textquery&fields=name,formatted_address,geometry' },
    ],
  },
  {
    id: 'mapbox', name: 'Mapbox', category: 'Weather & Maps', icon: 'Map',
    description: 'Geocoding and routing via Mapbox.',
    docsUrl: 'https://docs.mapbox.com/api/', baseUrl: 'https://api.mapbox.com',
    auth: 'api_key_query', authQueryName: 'access_token',
    fields: [f('key', 'Access token', 'pk.…')],
    actions: [
      { id: 'geocode', name: 'Geocode', description: 'Place search', method: 'GET', path: '/geocoding/v5/mapbox.places/{{q}}.json?limit=5' },
      { id: 'directions', name: 'Directions', description: 'Route between coordinates', method: 'GET', path: '/directions/v5/mapbox/driving/{{coordinates}}?geometries=geojson' },
    ],
  },

  // ==================== News & knowledge (many keyless) ====================
  {
    id: 'wikipedia', name: 'Wikipedia', category: 'Knowledge', icon: 'BookOpenCheck',
    description: 'Search articles and pull clean summaries — keyless.',
    docsUrl: 'https://en.wikipedia.org/api/rest_v1/', baseUrl: 'https://en.wikipedia.org',
    auth: 'none', fields: [],
    actions: [
      { id: 'search', name: 'Search articles', description: 'Full-text page search', method: 'GET', path: '/w/rest.php/v1/search/page?q={{q}}&limit=8' },
      { id: 'summary', name: 'Article summary', description: 'Clean summary of a page title', method: 'GET', path: '/api/rest_v1/page/summary/{{title}}' },
    ],
  },
  {
    id: 'hackernews', name: 'Hacker News', category: 'Knowledge', icon: 'News',
    description: 'Tech news search and front page via the Algolia HN API — keyless.',
    docsUrl: 'https://hn.algolia.com/api', baseUrl: 'https://hn.algolia.com/api/v1',
    auth: 'none', fields: [],
    actions: [
      { id: 'search', name: 'Search stories', description: 'Stories/comments by query', method: 'GET', path: '/search?query={{q}}&hitsPerPage=15' },
      { id: 'front_page', name: 'Front page', description: 'What is on HN right now', method: 'GET', path: '/search?tags=front_page&hitsPerPage=20' },
    ],
  },
  {
    id: 'stackoverflow', name: 'Stack Overflow', category: 'Knowledge', icon: 'HelpCircle',
    description: 'Search programming Q&A — keyless.',
    docsUrl: 'https://api.stackexchange.com/docs', baseUrl: 'https://api.stackexchange.com',
    auth: 'none', fields: [],
    actions: [
      { id: 'search', name: 'Search questions', description: 'Find answered questions', method: 'GET', path: '/2.3/search/advanced?order=desc&sort=relevance&q={{q}}&site=stackoverflow&filter=!nNPvSNdWme' },
    ],
  },
  {
    id: 'arxiv', name: 'arXiv', category: 'Knowledge', icon: 'GraduationCap',
    description: 'Scientific paper search on arXiv — keyless.',
    docsUrl: 'https://info.arxiv.org/help/api/index.html', baseUrl: 'https://export.arxiv.org/api',
    auth: 'none', fields: [],
    actions: [
      { id: 'search', name: 'Search papers', description: 'Papers matching a query', method: 'GET', path: '/query?search_query=all:"{{q}}"&max_results=8&sortBy=relevance' },
    ],
  },
  {
    id: 'openlibrary', name: 'Open Library', category: 'Knowledge', icon: 'LibraryBig',
    description: 'Search millions of books — keyless.',
    docsUrl: 'https://openlibrary.org/developers/api', baseUrl: 'https://openlibrary.org',
    auth: 'none', fields: [],
    actions: [
      { id: 'search', name: 'Search books', description: 'Books by title/author/subject', method: 'GET', path: '/search.json?q={{q}}&limit=10' },
      { id: 'work', name: 'Work details', description: 'One work by id', method: 'GET', path: '/works/{{work_id}}.json' },
    ],
  },
  {
    id: 'dictionary', name: 'Dictionary', category: 'Knowledge', icon: 'SpellCheck',
    description: 'Definitions, phonetics and synonyms — keyless.',
    docsUrl: 'https://dictionaryapi.dev/', baseUrl: 'https://api.dictionaryapi.dev/api/v2/entries/en',
    auth: 'none', fields: [],
    actions: [
      { id: 'define', name: 'Define word', description: 'Definitions of an English word', method: 'GET', path: '/{{word}}' },
    ],
  },
  {
    id: 'quotable', name: 'Quotable', category: 'Knowledge', icon: 'Quote',
    description: 'Random quotes and quote search — keyless.',
    docsUrl: 'https://github.com/lukePeavey/quotable', baseUrl: 'https://api.quotable.io',
    auth: 'none', fields: [],
    actions: [
      { id: 'random', name: 'Random quote', description: 'One inspiring quote', method: 'GET', path: '/random' },
      { id: 'search', name: 'Search quotes', description: 'Quotes by keyword/author', method: 'GET', path: '/search/quotes?query={{q}}&limit=10' },
    ],
  },
  {
    id: 'newsapi', name: 'NewsAPI', category: 'Knowledge', icon: 'Newspaper',
    description: 'Headlines and article search across sources.',
    docsUrl: 'https://newsapi.org/docs', baseUrl: 'https://newsapi.org/v2',
    auth: 'api_key_header', authHeaderName: 'X-Api-Key',
    fields: [f('key', 'API key')],
    actions: [
      { id: 'top', name: 'Top headlines', description: 'Headlines by country/topic', method: 'GET', path: '/top-headlines?country={{country}}&pageSize=15' },
      { id: 'everything', name: 'Search articles', description: 'Everything matching a query', method: 'GET', path: '/everything?q={{q}}&pageSize=15&sortBy=publishedAt' },
    ],
  },

  // ==================== Finance & crypto ====================
  {
    id: 'coingecko', name: 'CoinGecko', category: 'Finance', icon: 'Coins',
    description: 'Crypto prices, trends and market data — keyless.',
    docsUrl: 'https://docs.coingecko.com/reference/introduction', baseUrl: 'https://api.coingecko.com/api/v3',
    auth: 'none', fields: [],
    actions: [
      { id: 'price', name: 'Simple price', description: 'Price by coin ids (ids, vs_currencies)', method: 'GET', path: '/simple/price?ids={{ids}}&vs_currencies={{currencies}}&include_24hr_change=true' },
      { id: 'trending', name: 'Trending', description: 'What is trending on CoinGecko', method: 'GET', path: '/search/trending' },
      { id: 'markets', name: 'Top coins', description: 'Top coins by market cap', method: 'GET', path: '/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=15' },
    ],
  },
  {
    id: 'coinmarketcap', name: 'CoinMarketCap', category: 'Finance', icon: 'TrendingUp',
    description: 'Pro crypto market listings and quotes.',
    docsUrl: 'https://coinmarketcap.com/api/documentation/v1/', baseUrl: 'https://pro-api.coinmarketcap.com/v1',
    auth: 'api_key_header', authHeaderName: 'X-CMC_PRO_API_KEY',
    fields: [f('key', 'API key')],
    actions: [
      { id: 'listings', name: 'Latest listings', description: 'Top coins with quotes', method: 'GET', path: '/cryptocurrency/listings/latest?limit=15' },
      { id: 'quotes', name: 'Quote by symbol', description: 'Price of specific symbols', method: 'GET', path: '/cryptocurrency/quotes/latest?symbol={{symbol}}' },
    ],
  },
  {
    id: 'alphavantage', name: 'Alpha Vantage', category: 'Finance', icon: 'CandlestickChart',
    description: 'Stock quotes, FX and indicators.',
    docsUrl: 'https://www.alphavantage.co/documentation/', baseUrl: 'https://www.alphavantage.co',
    auth: 'api_key_query', authQueryName: 'apikey',
    fields: [f('key', 'API key (demo works)')],
    actions: [
      { id: 'quote', name: 'Stock quote', description: 'Global quote for a symbol', method: 'GET', path: '/query?function=GLOBAL_QUOTE&symbol={{symbol}}' },
      { id: 'fx', name: 'FX rate', description: 'Exchange rate between two currencies', method: 'GET', path: '/query?function=CURRENCY_EXCHANGE_RATE&from_currency={{from}}&to_currency={{to}}' },
    ],
  },
  {
    id: 'finnhub', name: 'Finnhub', category: 'Finance', icon: 'Landmark',
    description: 'Stock quotes and company news.',
    docsUrl: 'https://finnhub.io/docs/api', baseUrl: 'https://finnhub.io/api/v1',
    auth: 'api_key_query', authQueryName: 'token',
    fields: [f('key', 'API key')],
    actions: [
      { id: 'quote', name: 'Stock quote', description: 'Current price of a symbol', method: 'GET', path: '/quote?symbol={{symbol}}' },
      { id: 'news', name: 'Company news', description: 'News for a symbol (from/to YYYY-MM-DD)', method: 'GET', path: '/company-news?symbol={{symbol}}&from={{from}}&to={{to}}' },
    ],
  },
  {
    id: 'frankfurter', name: 'Exchange Rates', category: 'Finance', icon: 'ArrowLeftRight',
    description: 'ECB reference exchange rates — keyless.',
    docsUrl: 'https://frankfurter.dev/', baseUrl: 'https://api.frankfurter.app',
    auth: 'none', fields: [],
    actions: [
      { id: 'latest', name: 'Latest rates', description: 'Convert between currencies', method: 'GET', path: '/latest?from={{from}}&to={{to}}' },
      { id: 'history', name: 'Historical', description: 'Rates on a date (YYYY-MM-DD)', method: 'GET', path: '/{{date}}?from={{from}}&to={{to}}' },
    ],
  },

  // ==================== Web3 ====================
  {
    id: 'etherscan', name: 'Etherscan', category: 'Web3', icon: 'Link2',
    description: 'Ethereum balances, transactions and contract ABIs.',
    docsUrl: 'https://docs.etherscan.io/', baseUrl: 'https://api.etherscan.io',
    auth: 'api_key_query', authQueryName: 'apikey',
    fields: [f('key', 'API key (free tier ok)')],
    actions: [
      { id: 'balance', name: 'ETH balance', description: 'Balance of an address in wei', method: 'GET', path: '/api?module=account&action=balance&address={{address}}&tag=latest' },
      { id: 'txs', name: 'Transactions', description: 'Normal transactions of an address', method: 'GET', path: '/api?module=account&action=txlist&address={{address}}&page=1&offset=10&sort=desc' },
    ],
  },
  {
    id: 'alchemy', name: 'Alchemy', category: 'Web3', icon: 'FlaskConical',
    description: 'JSON-RPC node access for Ethereum chains.',
    docsUrl: 'https://docs.alchemy.com/reference/api-overview', baseUrl: 'https://eth-mainnet.g.alchemy.com/v2',
    auth: 'none',
    fields: [f('key', 'API key')],
    actions: [
      { id: 'block', name: 'Latest block', description: 'Current block number (JSON-RPC)', method: 'POST', path: '/{{key}}', bodyTemplate: '{"jsonrpc": "2.0", "id": 1, "method": "eth_blockNumber", "params": []}' },
      { id: 'balance', name: 'Address balance', description: 'ETH balance via JSON-RPC', method: 'POST', path: '/{{key}}', bodyTemplate: '{"jsonrpc": "2.0", "id": 1, "method": "eth_getBalance", "params": ["{{address}}", "latest"]}' },
    ],
  },
  {
    id: 'opensea', name: 'OpenSea', category: 'Web3', icon: 'Ship',
    description: 'NFT collections and stats from OpenSea.',
    docsUrl: 'https://docs.opensea.io/reference/api-overview', baseUrl: 'https://api.opensea.io/api/v2',
    auth: 'bearer',
    fields: [f('key', 'API key')],
    actions: [
      { id: 'collection', name: 'Collection stats', description: 'Floor price, volume of a collection', method: 'GET', path: '/collections/{{slug}}/stats' },
      { id: 'nft', name: 'Single NFT', description: 'Metadata of one NFT', method: 'GET', path: '/chain/{{chain}}/contract/{{contract}}/nfts/{{token_id}}' },
    ],
  },

  // ==================== Media & images ====================
  {
    id: 'tmdb', name: 'TMDB', category: 'Media', icon: 'Clapperboard',
    description: 'Movies, shows and people from The Movie Database.',
    docsUrl: 'https://developer.themoviedb.org/reference', baseUrl: 'https://api.themoviedb.org/3',
    auth: 'api_key_query', authQueryName: 'api_key',
    fields: [f('key', 'API key')],
    actions: [
      { id: 'search_movie', name: 'Search movies', description: 'Find movies by title', method: 'GET', path: '/search/movie?query={{q}}' },
      { id: 'trending', name: 'Trending this week', description: 'Trending movies', method: 'GET', path: '/trending/movie/week' },
      { id: 'search_tv', name: 'Search shows', description: 'Find TV shows', method: 'GET', path: '/search/tv?query={{q}}' },
    ],
  },
  {
    id: 'giphy', name: 'GIPHY', category: 'Media', icon: 'Smile',
    description: 'Search GIFs for chat and fun.',
    docsUrl: 'https://developers.giphy.com/docs/api/', baseUrl: 'https://api.giphy.com/v1',
    auth: 'api_key_query', authQueryName: 'api_key',
    fields: [f('key', 'API key (demo works)')],
    actions: [
      { id: 'search', name: 'Search GIFs', description: 'GIFs matching a query', method: 'GET', path: '/gifs/search?q={{q}}&limit=10&rating=pg' },
      { id: 'trending', name: 'Trending GIFs', description: 'What is trending now', method: 'GET', path: '/gifs/trending?limit=10&rating=pg' },
    ],
  },
  {
    id: 'unsplash', name: 'Unsplash', category: 'Media', icon: 'Image',
    description: 'Beautiful free photos — search by keyword.',
    docsUrl: 'https://unsplash.com/documentation', baseUrl: 'https://api.unsplash.com',
    auth: 'custom',
    authHeaders: { Authorization: 'Client-ID {{access_key}}' },
    fields: [f('access_key', 'Access key')],
    actions: [
      { id: 'search', name: 'Search photos', description: 'Photos by keyword', method: 'GET', path: '/search/photos?query={{q}}&per_page=10' },
      { id: 'random', name: 'Random photo', description: 'A random photo (optionally by topic)', method: 'GET', path: '/photos/random?query={{q}}' },
    ],
  },
  {
    id: 'pexels', name: 'Pexels', category: 'Media', icon: 'Camera',
    description: 'Free stock photos and videos.',
    docsUrl: 'https://www.pexels.com/api/documentation/', baseUrl: 'https://api.pexels.com/v1',
    auth: 'api_key_header', authHeaderName: 'Authorization',
    fields: [f('key', 'API key')],
    actions: [
      { id: 'search', name: 'Search photos', description: 'Photos by query', method: 'GET', path: '/search?query={{q}}&per_page=10' },
      { id: 'curated', name: 'Curated', description: 'Hand-picked trending photos', method: 'GET', path: '/curated?per_page=10' },
    ],
  },
  {
    id: 'pixabay', name: 'Pixabay', category: 'Media', icon: 'Images',
    description: 'Free images, vectors and videos.',
    docsUrl: 'https://pixabay.com/api/docs/', baseUrl: 'https://pixabay.com/api',
    auth: 'api_key_query', authQueryName: 'key',
    fields: [f('key', 'API key')],
    actions: [
      { id: 'search', name: 'Search images', description: 'Images by query', method: 'GET', path: '/?q={{q}}&image_type=photo&per_page=10' },
      { id: 'videos', name: 'Search videos', description: 'Stock video clips', method: 'GET', path: 'https://pixabay.com/api/videos/?q={{q}}&per_page=10' },
    ],
  },

  // ==================== Productivity & files ====================
  {
    id: 'google_drive', name: 'Google Drive', category: 'Productivity', icon: 'HardDrive',
    description: 'List, search and download Drive files — one-click connect (no token to paste).',
    docsUrl: 'https://developers.google.com/drive/api/reference/rest/v3', baseUrl: 'https://www.googleapis.com/drive/v3',
    auth: 'bearer',
    connector: 'google',
    fields: [fc('google', 'access_token', 'OAuth access token', 'ya29.…')],
    actions: [
      { id: 'list', name: 'List files', description: 'Your recent files', method: 'GET', path: '/files?pageSize=15&fields=files(id,name,mimeType,modifiedTime)' },
      { id: 'drive_list', name: 'List all files', description: 'Latest 15 files via the Drive files endpoint', method: 'GET', path: 'https://www.googleapis.com/drive/v3/files?pageSize=15' },
      { id: 'search', name: 'Search files', description: 'Files matching a query', method: 'GET', path: '/files?q={{q}}&pageSize=15&fields=files(id,name,mimeType)' },
      { id: 'download', name: 'Download file', description: 'Raw content of a file', method: 'GET', path: '/files/{{file_id}}?alt=media' },
    ],
  },
  {
    id: 'google_calendar', name: 'Google Calendar', category: 'Productivity', icon: 'CalendarDays',
    description: 'Read and create events on your calendars — one-click connect (no token to paste).',
    docsUrl: 'https://developers.google.com/workspace/calendar/api/reference/rest', baseUrl: 'https://www.googleapis.com/calendar/v3',
    auth: 'bearer',
    connector: 'google',
    fields: [fc('google', 'access_token', 'OAuth access token')],
    actions: [
      { id: 'events', name: 'Upcoming events', description: 'Next events on primary', method: 'GET', path: '/calendars/primary/events?timeMin={{timeMin_iso}}&maxResults=10&singleEvents=true&orderBy=startTime' },
      { id: 'calendar_today', name: "Today's events", description: 'Events on primary between today_start_iso and today_end_iso (RFC3339)', method: 'GET', path: 'https://www.googleapis.com/calendar/v3/calendars/primary/events?timeMin={{today_start_iso}}&timeMax={{today_end_iso}}&maxResults=15&singleEvents=true&orderBy=startTime' },
      { id: 'calendar_list', name: 'List calendars', description: 'All calendars on the account (ids for other actions)', method: 'GET', path: 'https://www.googleapis.com/calendar/v3/users/me/calendarList' },
      { id: 'create', name: 'Create event', description: 'Add an event (summary, start/end RFC3339)', method: 'POST', path: '/calendars/primary/events', bodyTemplate: '{"summary": "{{summary}}", "start": {"dateTime": "{{start}}"}, "end": {"dateTime": "{{end}}"}}' },
    ],
  },
  {
    id: 'google_sheets', name: 'Google Sheets', category: 'Productivity', icon: 'Sheet',
    description: 'Read and append rows in Google Sheets — one-click connect (no token to paste).',
    docsUrl: 'https://developers.google.com/sheets/api/reference/rest', baseUrl: 'https://sheets.googleapis.com/v4',
    auth: 'bearer',
    connector: 'google',
    fields: [fc('google', 'access_token', 'OAuth access token')],
    actions: [
      { id: 'values', name: 'Read range', description: 'Cell values of a range', method: 'GET', path: '/spreadsheets/{{spreadsheet_id}}/values/{{range}}' },
      { id: 'append', name: 'Append row', description: 'Add a row (range + values as A1 notation args)', method: 'POST', path: '/spreadsheets/{{spreadsheet_id}}/values/{{range}}:append?valueInputOption=USER_ENTERED', bodyTemplate: '{"values": {{rows_json}}}' },
      { id: 'meta', name: 'Sheet metadata', description: 'Tabs and dimensions', method: 'GET', path: '/spreadsheets/{{spreadsheet_id}}' },
    ],
  },
  {
    id: 'dropbox', name: 'Dropbox', category: 'Productivity', icon: 'Package2',
    description: 'List and read Dropbox files.',
    docsUrl: 'https://www.dropbox.com/developers/documentation', baseUrl: 'https://api.dropboxapi.com/2',
    auth: 'bearer',
    fields: [f('token', 'OAuth access token')],
    actions: [
      { id: 'list', name: 'List folder', description: 'Files in a path', method: 'POST', path: '/files/list_folder', bodyTemplate: '{"path": "{{path}}", "limit": 15}' },
      { id: 'download', name: 'Download file', description: 'File content', method: 'POST', path: 'https://content.dropboxapi.com/2/files/download', paramsIn: { path: 'body' } },
    ],
  },
  {
    id: 'one_note_mail', name: 'Outlook Mail', category: 'Productivity', icon: 'Inbox',
    description: 'Read and send Outlook mail via Microsoft Graph.',
    docsUrl: 'https://learn.microsoft.com/en-us/graph/api/overview', baseUrl: 'https://graph.microsoft.com/v1.0',
    auth: 'bearer',
    fields: [f('access_token', 'OAuth access token')],
    actions: [
      { id: 'messages', name: 'Recent mail', description: 'Latest inbox messages', method: 'GET', path: '/me/mailFolders/inbox/messages?$top=10&$select=subject,from,receivedDateTime,bodyPreview' },
      { id: 'send', name: 'Send mail', description: 'Send an email', method: 'POST', path: '/me/sendMail', bodyTemplate: '{"message": {"subject": "{{subject}}", "body": {"contentType": "Text", "content": "{{text}}"}, "toRecipients": [{"emailAddress": {"address": "{{to}}"}}]}}' },
    ],
  },
  {
    id: 'ipinfo', name: 'IP Geolocation', category: 'Weather & Maps', icon: 'LocateFixed',
    description: 'Where an IP address is located — free tier works keyless.',
    docsUrl: 'https://ipapi.co/api/', baseUrl: 'https://ipapi.co',
    auth: 'none', fields: [],
    actions: [
      { id: 'lookup', name: 'Lookup IP', description: 'City/country/ASN of an IP (use "mine" for self)', method: 'GET', path: '/{{ip}}/json/' },
    ],
  },

  // ==================== Search ====================
  {
    id: 'brave_search', name: 'Brave Search', category: 'Search', icon: 'SearchCheck',
    description: 'Independent web search results via the Brave API.',
    docsUrl: 'https://api-dashboard.search.brave.com/app/documentation', baseUrl: 'https://api.search.brave.com/res/v1',
    auth: 'api_key_header', authHeaderName: 'X-Subscription-Token',
    fields: [f('key', 'API key')],
    actions: [
      { id: 'web', name: 'Web search', description: 'Web results for a query', method: 'GET', path: '/web/search?q={{q}}&count=10' },
      { id: 'news', name: 'News search', description: 'News results', method: 'GET', path: '/news/search?q={{q}}&count=10' },
    ],
  },
  {
    id: 'google_search', name: 'Google Custom Search', category: 'Search', icon: 'Globe2',
    description: 'Programmable Google results (needs key + engine id).',
    docsUrl: 'https://developers.google.com/custom-search/v1/overview', baseUrl: 'https://www.googleapis.com/customsearch/v1',
    auth: 'query_all',
    fields: [f('key', 'API key'), f('cx', 'Engine ID', '', false)],
    actions: [
      { id: 'search', name: 'Web search', description: 'Google results for a query', method: 'GET', path: '?q={{q}}&num=10' },
      { id: 'images', name: 'Image search', description: 'Image results', method: 'GET', path: '?q={{q}}&num=10&searchType=image' },
    ],
  },
  {
    id: 'serpapi', name: 'SerpApi', category: 'Search', icon: 'ListFilter',
    description: 'Structured SERP data from Google, Bing and more.',
    docsUrl: 'https://serpapi.com/search-api', baseUrl: 'https://serpapi.com',
    auth: 'api_key_query', authQueryName: 'api_key',
    fields: [f('key', 'API key')],
    actions: [
      { id: 'search', name: 'Google SERP', description: 'Organic results for a query', method: 'GET', path: '/search?q={{q}}&num=10' },
    ],
  },

  // ==================== Communication extras ====================
  {
    id: 'postmark', name: 'Postmark', category: 'Communication', icon: 'MailWarning',
    description: 'Fast transactional email delivery + logs.',
    docsUrl: 'https://postmarkapp.com/developer', baseUrl: 'https://api.postmarkapp.com',
    auth: 'api_key_header', authHeaderName: 'X-Postmark-Server-Token',
    fields: [f('key', 'Server API token')],
    actions: [
      { id: 'send', name: 'Send email', description: 'Deliver an email', method: 'POST', path: '/email', bodyTemplate: '{"From": "{{from}}", "To": "{{to}}", "Subject": "{{subject}}", "TextBody": "{{text}}", "MessageStream": "outbound"}' },
      { id: 'messages', name: 'Outbound log', description: 'Recent sent messages', method: 'GET', path: '/messages/outbound?count=15' },
    ],
  },
  {
    id: 'whatsapp', name: 'WhatsApp Cloud API', category: 'Communication', icon: 'MessageSquareHeart',
    description: 'Send WhatsApp messages via the Meta Cloud API.',
    docsUrl: 'https://developers.facebook.com/docs/whatsapp/cloud-api', baseUrl: 'https://graph.facebook.com/v19.0',
    auth: 'bearer',
    fields: [f('token', 'Access token'), f('phone_number_id', 'Phone number ID')],
    actions: [
      { id: 'send_text', name: 'Send text', description: 'Message a WhatsApp user', method: 'POST', path: '/{{phone_number_id}}/messages', bodyTemplate: '{"messaging_product": "whatsapp", "to": "{{to}}", "type": "text", "text": {"body": "{{text}}"}}' },
    ],
  },

  // ==================== Security & misc ====================
  {
    id: 'cloudinary', name: 'Cloudinary', category: 'Media', icon: 'Mountain',
    description: 'Image/video asset inventory from Cloudinary.',
    docsUrl: 'https://cloudinary.com/documentation/admin_api', baseUrl: 'https://api.cloudinary.com/v1_1',
    auth: 'basic',
    fields: [f('cloud_name', 'Cloud name', '', false), f('api_key', 'API key', '', false), f('api_secret', 'API secret')],
    actions: [
      { id: 'resources', name: 'List assets', description: 'Recent image uploads', method: 'GET', path: '/{{cloud_name}}/resources/image?max_results=15', paramsIn: { cloud_name: 'path' } },
    ],
  },
  {
    id: 'lastfm', name: 'Last.fm', category: 'Media', icon: 'Disc3',
    description: 'Music charts, artists and scrobbles.',
    docsUrl: 'https://www.last.fm/api', baseUrl: 'https://ws.audioscrobbler.com/2.0',
    auth: 'api_key_query', authQueryName: 'api_key',
    fields: [f('key', 'API key')],
    actions: [
      { id: 'top_artists', name: 'Top artists chart', description: 'Global chart', method: 'GET', path: '/?method=chart.gettopartists&format=json&limit=15' },
      { id: 'artist', name: 'Artist info', description: 'Bio + stats of an artist', method: 'GET', path: '/?method=artist.getinfo&artist={{artist}}&format=json' },
      { id: 'search', name: 'Search tracks', description: 'Track search', method: 'GET', path: '/?method=track.search&track={{q}}&format=json&limit=10' },
    ],
  },
  {
    id: 'omdb', name: 'OMDb', category: 'Media', icon: 'Film',
    description: 'Movie/series info by title or IMDb id.',
    docsUrl: 'https://www.omdbapi.com/#documentation', baseUrl: 'https://www.omdbapi.com',
    auth: 'api_key_query', authQueryName: 'apikey',
    fields: [f('key', 'API key (free tier ok)')],
    actions: [
      { id: 'search', name: 'Search titles', description: 'Movies/series matching a query', method: 'GET', path: '/?s={{q}}&type=movie' },
      { id: 'by_id', name: 'Title details', description: 'Full details by IMDb id', method: 'GET', path: '/?i={{imdb_id}}&plot=full' },
    ],
  },
  {
    id: 'nasa', name: 'NASA', category: 'Knowledge', icon: 'Rocket',
    description: 'Space photos, asteroids and APOD — DEMO_KEY works instantly.',
    docsUrl: 'https://api.nasa.gov/', baseUrl: 'https://api.nasa.gov',
    auth: 'api_key_query', authQueryName: 'api_key',
    fields: [f('key', 'API key (DEMO_KEY works)', 'DEMO_KEY')],
    actions: [
      { id: 'apod', name: 'Astronomy picture', description: 'Picture of the day (+explanation)', method: 'GET', path: '/planetary/apod' },
      { id: 'neo', name: 'Near-Earth objects', description: 'Asteroids this week', method: 'GET', path: '/neo/rest/v1/feed?start_date={{date}}' },
      { id: 'epic', name: 'EPIC earth', description: 'Latest full-disk earth images', method: 'GET', path: '/EPIC/api/natural/images' },
    ],
  },

  // ==================== Round out the 100+ ====================
  {
    id: 'quickbooks', name: 'QuickBooks', category: 'Business', icon: 'Calculator',
    description: 'Company info and reports from QuickBooks Online.',
    docsUrl: 'https://developer.intuit.com/app/developer/qbo/docs/api/accounting/all-entities/companyinfo', baseUrl: 'https://quickbooks.api.intuit.com/v3/company',
    auth: 'bearer',
    fields: [f('token', 'OAuth bearer token'), f('company_id', 'Realm/Company ID', '', false)],
    actions: [
      { id: 'company', name: 'Company info', description: 'Metadata of the company', method: 'GET', path: '/{{company_id}}/companyinfo/{{company_id}}' },
      { id: 'query', name: 'SQL query', description: 'Run a QuickBooks SQL query (e.g. SELECT * FROM Invoice MAXRESULTS 10)', method: 'GET', path: '/{{company_id}}/query?query={{query}}' },
    ],
  },
  {
    id: 'intercom', name: 'Intercom', category: 'Business', icon: 'MessagesSquare',
    description: 'Contacts and conversations from Intercom.',
    docsUrl: 'https://developers.intercom.com/docs/references/rest-api', baseUrl: 'https://api.intercom.io',
    auth: 'bearer',
    fields: [f('token', 'Access token')],
    actions: [
      { id: 'contacts', name: 'List contacts', description: 'Your users/leads', method: 'GET', path: '/contacts?per_page=15' },
      { id: 'conversations', name: 'Conversations', description: 'Recent conversations', method: 'GET', path: '/conversations?per_page=15' },
    ],
  },
  {
    id: 'freshdesk', name: 'Freshdesk', category: 'Business', icon: 'Headset',
    description: 'Tickets from your Freshdesk support portal.',
    docsUrl: 'https://developers.freshdesk.com/api/', baseUrl: 'https://{{domain}}.freshdesk.com/api/v2',
    auth: 'basic',
    fields: [f('domain', 'Domain', 'yourco', false), f('key', 'API key')],
    actions: [
      { id: 'tickets', name: 'Recent tickets', description: 'Latest support tickets', method: 'GET', path: '/tickets?per_page=15', paramsIn: { domain: 'path' } },
      { id: 'contacts', name: 'List contacts', description: 'Customer contacts', method: 'GET', path: '/contacts?per_page=15', paramsIn: { domain: 'path' } },
    ],
  },
  {
    id: 'square', name: 'Square', category: 'Business', icon: 'Store',
    description: 'Payments and orders from Square.',
    docsUrl: 'https://developer.squareup.com/reference/square', baseUrl: 'https://connect.squareup.com/v2',
    auth: 'bearer',
    fields: [f('token', 'Access token')],
    actions: [
      { id: 'payments', name: 'List payments', description: 'Recent payments', method: 'POST', path: '/payments/list', bodyTemplate: '{"limit": 15}' },
      { id: 'orders', name: 'Search orders', description: 'Recent orders of a location', method: 'POST', path: '/orders/search', bodyTemplate: '{"location_ids": ["{{location_id}}"], "limit": 15}' },
    ],
  },
  {
    id: 'woocommerce', name: 'WooCommerce', category: 'Business', icon: 'ShoppingCart',
    description: 'Orders and products from a WooCommerce store.',
    docsUrl: 'https://woocommerce.github.io/woocommerce-rest-api-docs/', baseUrl: 'https://{{store_url}}/wp-json/wc/v3',
    auth: 'basic',
    fields: [f('store_url', 'Store domain', 'yourshop.com (no https://)', false), f('consumer_key', 'Consumer key', 'ck_…', false), f('consumer_secret', 'Consumer secret', 'cs_…')],
    actions: [
      { id: 'orders', name: 'Recent orders', description: 'Latest orders', method: 'GET', path: '/orders?per_page=15', paramsIn: { store_url: 'path' } },
      { id: 'products', name: 'List products', description: 'Catalog', method: 'GET', path: '/products?per_page=15', paramsIn: { store_url: 'path' } },
    ],
  },
  {
    id: 'docusign', name: 'DocuSign', category: 'Business', icon: 'FileSignature',
    description: 'List envelopes (documents out for signature).',
    docsUrl: 'https://developers.docusign.com/platform/api', baseUrl: 'https://demo.docusign.net/restapi',
    auth: 'bearer',
    fields: [f('token', 'OAuth access token'), f('account_id', 'API account ID', '', false)],
    actions: [
      { id: 'envelopes', name: 'List envelopes', description: 'Recent envelopes of the account', method: 'GET', path: '/v2.1/accounts/{{account_id}}/envelopes?from_date=2024-01-01' },
    ],
  },
  {
    id: 'monday', name: 'monday.com', category: 'Dev Tools', icon: 'LayoutDashboard',
    description: 'Boards and items on monday.com (GraphQL).',
    docsUrl: 'https://developer.monday.com/api-reference/docs', baseUrl: 'https://api.monday.com/v2',
    auth: 'api_key_header', authHeaderName: 'Authorization',
    fields: [f('token', 'API token')],
    actions: [
      { id: 'boards', name: 'My boards', description: 'First 15 boards', method: 'POST', path: '/', bodyTemplate: '{"query": "boards(limit: 15) { id name items_count }"}' },
      { id: 'items', name: 'Board items', description: 'Items of one board', method: 'POST', path: '/', bodyTemplate: '{"query": "boards(ids: {{board_id}}) { items_page(limit: 10) { items { name } } }"}' },
    ],
  },
  {
    id: 'confluence', name: 'Confluence', category: 'Dev Tools', icon: 'BookMarked',
    description: 'Search and read your Confluence wiki.',
    docsUrl: 'https://developer.atlassian.com/cloud/confluence/rest/v2/', baseUrl: 'https://{{site}}.atlassian.net/wiki/api/v2',
    auth: 'basic',
    fields: [f('site', 'Site subdomain', 'yourco', false), f('email', 'Account email'), f('token', 'API token')],
    actions: [
      { id: 'pages', name: 'Pages', description: 'Pages of a space', method: 'GET', path: '/spaces/{{space_id}}/pages?limit=15' },
    ],
  },
  {
    id: 'openweathermap_air', name: 'Air Quality', category: 'Weather & Maps', icon: 'Wind',
    description: 'Air pollution index worldwide (OpenWeather).',
    docsUrl: 'https://openweathermap.org/api/air-pollution', baseUrl: 'https://api.openweathermap.org/data/2.5',
    auth: 'api_key_query', authQueryName: 'appid',
    fields: [f('key', 'OpenWeather API key')],
    actions: [
      { id: 'air', name: 'Air quality', description: 'AQI for coordinates', method: 'GET', path: '/air_pollution?lat={{lat}}&lon={{lon}}' },
    ],
  },
  {
    id: 'github_gql', name: 'GitHub GraphQL', category: 'Dev Tools', icon: 'Github',
    description: 'Advanced GitHub GraphQL queries (projects, discussions, contributions).',
    docsUrl: 'https://docs.github.com/en/graphql', baseUrl: 'https://api.github.com/graphql',
    auth: 'bearer', authPrefix: 'token',
    fields: [f('token', 'Personal access token')],
    actions: [
      { id: 'viewer', name: 'Viewer', description: 'Who the token belongs to', method: 'POST', path: '/', bodyTemplate: '{"query": "{ viewer { login name } }"}' },
      { id: 'contributions', name: 'Contribution calendar', description: 'Your contribution graph', method: 'POST', path: '/', bodyTemplate: '{"query": "{ viewer { contributionsCollection { contributionCalendar { totalContributions } } } }"}' },
    ],
  },
];
