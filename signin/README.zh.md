# 用 xcmo 登录

用 [xcmo](https://xcmo.ai/zh) 的人打开你的工具，就已经是登录好的。第一次来，当场在你这边开好账号；以后再来，什么都不用做。不用设密码，也不用贴密钥。

它就是标准的 OpenID Connect，和「用 Google 登录」一样，现成的登录库都能接。手头没有的，从这里拷一个文件就行。

| | |
|---|---|
| [node/xcmo-signin.mjs](node/xcmo-signin.mjs) | Node 20 以上，不带依赖 |
| [python/xcmo_signin.py](python/xcmo_signin.py) | Python 3.10 以上，只用标准库 |
| [check.mjs](check.mjs) | 在你电脑上冒充 xcmo，想办法骗过你的网站 |
| [examples/](examples) | 两种语言各一个能跑的小网站 |

账号是你的：开在你的网站上，按你的条款。你发出去的密钥，xcmo 看不到。

[English](README.md)

## 五步接上

**1. 建好它。** `client_id` 由我们给；没拿到之前，自测时随便填一个。

```js
import { decide, Signin } from './xcmo-signin.mjs'

const xcmo = new Signin({ client_id: 'your-tool', redirect_uri: 'https://example.com/signin/xcmo/callback' })
```

**2. 加一个起跳链接。** xcmo 会这样打开它：`/signin/xcmo?iss=https://xcmo.ai&target_link_uri=https://example.com/some/page`。你自己登录页上的按钮也可以用它，不带后面的参数就行。

```js
const { url, saved } = await xcmo.start(query) // query：问号后面那一段
// 把 saved 放进 HttpOnly、Secure、SameSite=Lax 的 cookie，留 15 分钟，再跳转到 url
```

**3. 加一个回调地址。**

```js
const who = await xcmo.finish(query, saved) // { sub, email, terms_at, agreed, next }
```

state、issuer、签名、aud、时间、nonce，它都会验。有一样不对，就抛 `SigninError`：谁也别登录，让他从起跳链接重新来一次。`code` 是 `access_denied` 的，是他自己点了取消，送回登录页就行。`terms_at` 是他同意你条款的时间（秒），只在头一次来时有，留作记录。

**4. 认出是谁**（见下一节），登录好，跳转到 `who.next`。这是链接里要去的那一页；如果它指的不是你的网站，这里就是你的首页。

**5. 跑一遍自测，再写信给我们。** 两样都在下面。

Python 里名字一样：`xcmo.start(query)["url"]`、`xcmo.finish(query, saved)["sub"]`。

## 来的是谁

```js
decide({ bound, email_taken }) // 这个 sub 绑过账号没有？这个邮箱有没有账号在用？
```

| 它说 | 你做 |
|---|---|
| `sign-in` | 登录进这个 `sub` 绑着的账号。 |
| `create` | 开一个账号，把 `sub` 记在上面。如果 `who.agreed` 是 false，先出一页你的条款和一个按钮。 |
| `own-login-first` | 别让他进。请他用你原来的办法登录一次，登录的账号邮箱一样，再把 `sub` 绑上去。他已经登录着这个账号的，在你的页面上点一下「连接」就行。 |

认人看 `sub`，它不会变，邮箱会变。比邮箱时先都转成小写。

等他点按钮、等他登录的时候，把 `sub` 和邮箱存在服务器的会话里。放在 cookie 或表单里，谁都能改。

`agreed` 的意思是：他 24 小时以内在 xcmo 同意过你的条款。这个只在他头一次来时带。以后不先出按钮就开号，他删掉的账号会自己又回来。

## 断开

用户可以在你的设置里断开，也可以在 xcmo 那边断开。两边做的事一样：从 xcmo 进来的会话全部退出，这样登录以后发出去的密钥作废，忘掉这个 `sub`。账号留着，他自己另外建的密钥也不动。他下次再来就是 `own-login-first`，不会不知不觉又连上。

经 xcmo 开的账号没有密码。要留一条用邮箱能进来的路，比如登录链接、重设密码。

想知道谁在 xcmo 那边断开了，给我们一个断开通知地址，我们会往那里发一条签了名的通知。

```js
const sub = await xcmo.disconnect(body) // 我们 POST 过去的表单
```

办好了回 200，本来就没什么要办的也回 200。抛了 `SigninError` 的，`code` 是 `refused` 就回 400，是 `unreachable` 就回 503。收到 400 我们不再发；收到 503 每十分钟再发一次，最多三天。你收下以前，这个人没法重新连接。

## 命令行工具

加一个 `yourtool login --xcmo`：

1. 在 `http://127.0.0.1` 上随便找个空端口等着。生成一个 state、一个 PKCE 的 verifier，都自己留着。
2. 用系统浏览器打开你的起跳链接。`target_link_uri` 填你自己的授权页，参数里带上端口、state 和 challenge（verifier 的 SHA-256）。
3. 他到那一页时已经登录好了。把授权码和 state 发到等着的端口。命令行比对 state，再拿授权码和 verifier 换密钥，和你现在的登录一样。

授权码只许发回这台电脑。给命令行的密钥够干活就行，不能付款，也不能改设置。

## 自测

启动网站时带上 `XCMO_ISSUER=http://127.0.0.1:4411`（用别的登录库的，把 issuer 指到这里），然后：

```
node check.mjs http://localhost:3000/signin/xcmo http://localhost:3000/me http://localhost:3000/signin/xcmo/logout
```

第一个是起跳链接，最后一个是断开通知地址，没有就不写。中间那个告诉它现在登录的是谁：返回 JSON，里面有他的邮箱，`{"email": "…"}`；没人登录时就没有这一项。只在开发环境里有的地址也行。

它先像真人那样登录，再换着法子作假。真的 xcmo 不收的写法，它也不收。每一条都写明 `ok` 还是 `FAIL`，没过的说怎么改。它只访问你这台电脑上的地址，会在你的开发数据库里留下几个 `check-…` 账号。

## 拿 client_id

写信到 team@xcmo.ai，附上：

- 工具的名字、首页，用两三个词说它是做什么的
- 回调地址、起跳链接，有断开通知地址的也写上，都要 https
- 服务条款和隐私政策的链接
- 想用客户端密钥的：用 32 个随机字节，写成十六进制，只把这串字的 SHA-256 发给我们。密钥本身填进 `new Signin` 的 `client_secret`

我们有人看过以后，回信给你 `client_id`。接上以后 xcmo 说链接不对的，看那一页的源码：有一句注释写着是 `client_id` 还是 `redirect_uri` 不对。

## 用自己的登录库

issuer 是 `https://xcmo.ai`，其余的都在[发现文档](https://xcmo.ai/.well-known/openid-configuration)里。只有授权码这一种流程，PKCE（S256）、`state`、`nonce` 都要带；scope 填 `openid email`；令牌用 RS256 签名。`prompt` 只收 `none`、`login`、`consent`，`response_mode` 只收 `query`。带 `prompt=none` 时，要他动手才行的，回 `login_required` 或 `consent_required`。起跳链接、上面三种情况、断开，登录库多半不管，要自己写。

[MIT 许可](../LICENSE)。
