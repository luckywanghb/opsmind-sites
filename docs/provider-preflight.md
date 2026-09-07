# Provider documentation preflight

Checked 2026-09-08 against the official [DeepSeek Responses API reference](https://api-docs.deepseek.com/api/create-response/) and [compatibility guide](https://api-docs.deepseek.com/guides/responses_api/).

The documented API supports `POST /responses`, `deepseek-v4-flash`, message items with string content, and `text.format` using a named JSON schema. This matches the current adapter's request format at a documentation level. DeepSeek documents stateless requests, so application-owned bounded conversation context remains necessary.

This is not a real provider check: no key was available and no successful request was sent. Schema acceptance, latency, paraphrase behavior and actual successful/failure responses still require live verification. Documentation compatibility must not be substituted for that release evidence.
