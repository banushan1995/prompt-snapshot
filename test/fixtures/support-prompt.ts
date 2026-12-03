/** An example prompt template, shaped like an Anthropic Messages API request. */
export function buildSupportRequest(input: { customer: string; tier: 'free' | 'gold'; question: string }) {
  const rules = [
    'Answer in at most three sentences.',
    'Never invent order numbers or tracking links.',
    input.tier === 'gold' ? 'This is a gold customer: offer a callback if the issue is not solved.' : null,
  ].filter(Boolean);

  return {
    model: 'claude-sonnet-5-5',
    max_tokens: 512,
    system: `You are the support assistant for Acme.\n\nRules:\n${rules.map((r) => `- ${r}`).join('\n')}`,
    messages: [{ role: 'user', content: `Customer ${input.customer} asks: ${input.question}` }],
    tools: [
      {
        name: 'get_order',
        description: 'Look up an order by its number.',
        input_schema: { type: 'object', properties: { order_id: { type: 'string' } }, required: ['order_id'] },
      },
    ],
  };
}
