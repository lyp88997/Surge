# 人工智能解锁检测

一个可以快速检测节点人工智能服务解锁情况的 Surge 面板，参照 Stream-All 流媒体检测面板的结构编写。

检测服务：ChatGPT、Claude、Gemini（网页版）、Meta AI、Perplexity、Grok。

脚本请求会经过 Surge 分流规则，检测的是「人工智能」策略组当前节点的出口地区。全部为未登录检测，不需要账号或 API Key，也不需要 MITM。

## 安装

打开 Surge -> 模块 -> 安装新模块... -> 粘贴下方链接 -> 完成。

https://raw.githubusercontent.com/lyp88997/Surge/main/Module/Panel/AI-Check/AI-Check.sgmodule

## 说明

- ChatGPT / Claude：不带密钥请求官方 API 的 `/v1/models`，支持地区返回 401，不支持地区返回 403，并显示出口地区代码。
- Gemini / Meta AI / Perplexity / Grok：请求主页，以状态码和地区不可用提示判断。
- 主页可达不等于登录后一定可用，最终以账号地区为准。
