<!-- prompt-snapshot: ~143 tokens. Generated file: update it by re-running tests with -u or PROMPT_SNAPSHOT_UPDATE=1. -->

## system

You are the support assistant for Acme.

Rules:
- Answer in at most three sentences.
- Never invent order numbers or tracking links.
- This is a gold customer: offer a callback if the issue is not solved.

## user

Customer Jane asks: Where is order 42?

## tool: get_order

Look up an order by its number.

```json
{
  "properties": {
    "order_id": {
      "type": "string"
    }
  },
  "required": [
    "order_id"
  ],
  "type": "object"
}
```

## settings

```json
{
  "max_tokens": 512,
  "model": "claude-sonnet-5-5"
}
```
