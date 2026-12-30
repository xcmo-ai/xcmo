# xcmo

**产品做好了，没人来。**

[xcmo](https://xcmo.ai/zh) 是一位 AI 营销负责人，给创业者和小团队用。它跑在你自己的电脑上，Mac 和 Windows 11 都行，在 Claude Code 或 Codex 里工作：先想清楚付费客户能从哪来，再自己动手做，包括 [AI 搜索](https://xcmo.ai/zh/geo)、[SEO](https://xcmo.ai/zh/seo)、[冷邮件](https://xcmo.ai/zh/cold-email)、[社媒和短视频](https://xcmo.ai/zh/social)。

这个仓库是它的插件，在你的 AI 工具里就能把 xcmo 装好。

[English](README.md)

## 安装

Claude Code：

```
/plugin marketplace add xcmo-ai/xcmo
/plugin install xcmo@xcmo
```

Codex：

```
codex plugin marketplace add xcmo-ai/xcmo
codex plugin add xcmo@xcmo
```

然后在产品的文件夹里新开一个对话，说一句：

> 用 xcmo 给我找客户

不装插件也行，把这句贴给你的 AI 工具。Mac 上贴：

> 安装 xcmo：在这台电脑上运行 `curl -fsSL https://xcmo.ai/install.sh | sh`，按其输出操作，然后在项目文件夹（没有就新建一个）中运行 xcmo init。如果这里运行不了命令，请提示改用 Claude 的 Code 或 ChatGPT 的 Codex。

Windows 11 上贴：

> 安装 xcmo：在这台电脑上运行 `powershell -NoProfile -ExecutionPolicy Bypass -c "irm https://xcmo.ai/install.ps1 | iex"`，按其输出操作，然后在项目文件夹（没有就新建一个）中运行 xcmo init。如果这里运行不了命令，请提示改用 Claude 的 Code 或 ChatGPT 的 Codex。

## 装好以后

1. 它先读你的官网，告诉你一个真的发现；你点头，再看你后台的数。最后才问，最多三个问题。
2. 它写出增长计划，每条渠道附一份样稿。你批一次，在网页上点，或者用自己的话回复都行。
3. 之后它照计划自己做，看结果自己调整。回复来找你的人、花钱，每次都先问你。
4. 每天一份日报，每周一份周报，都很短。

详细的看 [xcmo 怎么工作](https://xcmo.ai/zh/how-it-works)，以及[让 AI 替我发信发帖安全吗](https://xcmo.ai/zh/ai-marketing-safety)。

## 需要准备什么

- 一个能在线购买，或者能预约通话的产品。还没开卖也行，它先替你找到想要的人。
- 一台 Apple 芯片的 Mac（macOS 14.4 或更高），或一台 Windows 11 电脑。
- Claude Code 或 Codex，用你自己的订阅。

注册、出计划、批准都免费，要开始往外发的时候才订阅，价格见[价格页](https://xcmo.ai/zh/pricing)。

## 延伸阅读

- [Claude Code 能做营销吗？](https://xcmo.ai/zh/claude-code-marketing)
- [什么是 AI CMO？](https://xcmo.ai/zh/blog/what-is-an-ai-cmo)
- [怎么选 AI CMO](https://xcmo.ai/zh/blog/how-to-choose-an-ai-cmo)
- [独立开发者先做哪条营销渠道？](https://xcmo.ai/zh/blog/which-marketing-channel-first)

做插件的，可以接[用 xcmo 登录](signin/README.zh.md)。

每一版改了什么见[更新记录](CHANGELOG.md)。有问题写信到 team@xcmo.ai。

## 许可

这个仓库里的文件用 [MIT 许可](LICENSE)。它们安装的 xcmo 程序是商业软件，按[服务条款](https://xcmo.ai/zh/terms)使用。
