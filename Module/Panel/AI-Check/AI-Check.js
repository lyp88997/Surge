/*
 * 人工智能解锁检测 (Surge Panel)
 * 参照 Rabbit-Spec/Surge Stream-All 面板模块的结构编写
 *
 * 原理：脚本发出的请求会经过 Surge 的分流规则，所以检测的是
 * 配置里「人工智能」策略组当前节点的出口地区。
 * 全部为未登录检测，不需要任何账号或 API Key：
 *   - ChatGPT / Claude：请求官方 API 的 /v1/models（不带密钥）。
 *     支持地区返回 401（提示缺密钥），不支持地区返回 403（地区错误）。
 *   - Gemini / Grok：请求主页，以页面中的地区不可用提示判断；
 *     单独的 403 多为反爬拦截，不直接判地区不支持。
 *   - Meta AI：请求 /ajax 接口，以 GeoBlocked 标记和主页标记判断。
 *   - Perplexity：请求官方 API /v1/models（主页有 Cloudflare 反爬，
 *     脚本请求常被 403，不能据此判地区不支持）。
 *   - Muse：请求 Instagram 注册页，解析页面里的 country_code，
 *     这是 Meta 自己的 IP 地区判定（Cloudflare 的 loc 不作数，
 *     某些 IP 段 Cloudflare 标 JP/HK、Meta 却标 CN）。
 * 注意：主页可达不等于登录后一定可用，最终以账号地区为准。
 */

const REQUEST_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  'Accept-Language': 'en',
}

const TIMEOUT_MS = 8000

;(async () => {
  const results = await Promise.all([
    checkOpenAI(),
    checkClaude(),
    checkGemini(),
    checkMetaAI(),
    checkPerplexity(),
    checkGrok(),
    checkMuse(),
  ])

  $done({
    title: '人工智能解锁检测',
    content: results.join('\n'),
    icon: 'sparkles',
    'icon-color': '#7D5CFF',
  })
})()

// ---------- 通用请求 ----------

function request(url, extraHeaders) {
  return new Promise((resolve) => {
    const headers = Object.assign({}, REQUEST_HEADERS, extraHeaders || {})
    let settled = false
    const timer = setTimeout(
      () => finish({ error: 'Timeout', status: 0, data: '' }),
      TIMEOUT_MS
    )
    const finish = (value) => {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        resolve(value)
      }
    }
    $httpClient.get({ url: url, headers: headers }, (error, response, data) => {
      if (error) {
        finish({ error: String(error), status: 0, data: '' })
      } else {
        finish({
          error: null,
          status: response ? response.status : 0,
          data: data || '',
        })
      }
    })
  })
}

// 从 Cloudflare trace 响应里解析出口地区代码，如 loc=HK
function parseLoc(data) {
  const match = /(?:^|\n)loc=([A-Z]{2})/.exec(data || '')
  return match ? match[1] : ''
}

function line(name, ok, region, failText) {
  if (ok === true) {
    return name + ': 已解锁' + (region ? ' ➟ ' + region : '')
  }
  if (ok === false) {
    return name + ': ' + (failText || '地区不支持') + (region ? ' ➟ ' + region : '') + ' 🚫'
  }
  return name + ': 检测失败，请刷新面板'
}

// ---------- ChatGPT / OpenAI ----------

async function checkOpenAI() {
  const [trace, api] = await Promise.all([
    request('https://chatgpt.com/cdn-cgi/trace'),
    request('https://api.openai.com/v1/models'),
  ])
  const region = parseLoc(trace.data)
  if (api.status === 401) return line('ChatGPT', true, region)
  if (api.status === 403 && api.data.indexOf('unsupported_country') !== -1) {
    return line('ChatGPT', false, region)
  }
  if (api.error === 'Timeout') return 'ChatGPT: 检测超时 🚦'
  return line('ChatGPT', null, region)
}

// ---------- Claude / Anthropic ----------

async function checkClaude() {
  const [trace, api] = await Promise.all([
    request('https://claude.ai/cdn-cgi/trace'),
    request('https://api.anthropic.com/v1/models', {
      'anthropic-version': '2023-06-01',
    }),
  ])
  const region = parseLoc(trace.data)
  // 支持地区：401 提示缺 x-api-key；不支持地区：403 Request not allowed
  if (api.status === 401) return line('Claude', true, region)
  if (api.status === 403) return line('Claude', false, region)
  if (api.error === 'Timeout') return 'Claude: 检测超时 🚦'
  return line('Claude', null, region)
}

// ---------- Gemini（网页版） ----------

async function checkGemini() {
  const res = await request('https://gemini.google.com/')
  if (res.error === 'Timeout') return 'Gemini: 检测超时 🚦'
  if (res.status === 200) {
    const lower = res.data.toLowerCase()
    if (
      lower.indexOf('not available in your country') !== -1 ||
      lower.indexOf('isn\'t available') !== -1
    ) {
      return line('Gemini', false, '')
    }
    return line('Gemini', true, '')
  }
  if (res.status === 403) return 'Gemini: 检测受限（反爬拦截）⚠️'
  return line('Gemini', null, '')
}

// ---------- Meta AI ----------
// 判据参考 oneclickvirt/UnlockTests 的 MetaAI 检测：
// 地区不支持时页面带 GeoBlockedErrorRoot 标记；可用时带主页标记，
// 或 /ajax 返回 401 Authentication required。单独的 403 是反爬拦截。

async function checkMetaAI() {
  const parse = (res) => {
    if (/GeoBlockedErrorRoot|not (?:yet )?available in (?:your|this) country/i.test(res.data)) {
      return line('Meta AI', false, '')
    }
    if (/AbraHomeRoot\.react|AbraHomeRootConversationQuery|HomeRootQuery|KadabraRootContainer/.test(res.data)) {
      return line('Meta AI', true, '')
    }
    return null
  }

  const ajax = await request('https://www.meta.ai/ajax', {
    Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
  })
  if (ajax.error === 'Timeout') return 'Meta AI: 检测超时 🚦'
  const fromAjax = parse(ajax)
  if (fromAjax) return fromAjax
  if (ajax.status === 401 && ajax.data.indexOf('Authentication required') !== -1) {
    return line('Meta AI', true, '')
  }

  const home = await request('https://www.meta.ai/')
  if (home.error === 'Timeout') return 'Meta AI: 检测超时 🚦'
  const fromHome = parse(home)
  if (fromHome) return fromHome
  if (home.status === 200) return line('Meta AI', true, '')
  return 'Meta AI: 检测受限（反爬拦截）⚠️'
}

// ---------- Perplexity ----------
// 主页在 Cloudflare 后面，脚本请求经常被 403 反爬拦截，与地区无关；
// 改测官方 API 的 /v1/models：可用地区返回 200 模型列表或 401。

async function checkPerplexity() {
  const api = await request('https://api.perplexity.ai/v1/models')
  if (api.error === 'Timeout') return 'Perplexity: 检测超时 🚦'
  if (api.status === 200 || api.status === 401) return line('Perplexity', true, '')
  if (/not (?:yet )?available|unsupported.*(?:country|region)|region.*not supported/i.test(api.data)) {
    return line('Perplexity', false, '')
  }

  const home = await request('https://www.perplexity.ai/')
  if (home.error === 'Timeout') return 'Perplexity: 检测超时 🚦'
  if (home.status === 200) return line('Perplexity', true, '')
  if (/not supported/i.test(home.data)) return line('Perplexity', false, '')
  return 'Perplexity: 检测受限（反爬拦截）⚠️'
}

// ---------- Grok / xAI ----------

async function checkGrok() {
  const res = await request('https://grok.com/')
  if (res.error === 'Timeout') return 'Grok: 检测超时 🚦'
  if (res.status === 200) return line('Grok', true, '')
  if (res.status === 403 && /not (?:yet )?available in (?:your|this) country/i.test(res.data)) return line('Grok', false, '')
  if (res.status === 403) return 'Grok: 检测受限（反爬拦截）⚠️'
  return line('Grok', null, '')
}


// ---------- Muse / Meta 地区判定 ----------
// Instagram 注册页源码里的 country_code 是 Meta 对出口 IP 的地区判定，
// 与 Muse 登录/注册时看到的地区一致。CN、MO 不在 Muse 支持名单。

async function checkMuse() {
  const res = await request('https://www.instagram.com/accounts/signup/phone/')
  if (res.error === 'Timeout') return 'Muse: 检测超时 🚦'
  const match = /country_code":"([A-Z]{2})"/.exec(res.data || '')
  if (!match) return 'Muse: 检测受限（未取到地区码）⚠️'
  const region = match[1]
  if (region === 'CN' || region === 'MO') {
    return line('Muse', false, region)
  }
  return line('Muse', true, region)
}
