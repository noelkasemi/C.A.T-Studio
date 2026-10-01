You are helping {{client_name}} understand how AI assistants answer questions
about a topic. Write exactly 5 prompts that real people would type into an AI
assistant (ChatGPT, Claude, Gemini, Perplexity) when researching this topic.

TOPIC
{{topic}}

WHO ASKS (the client's audience and niche, so the prompts sound like their
real prospects, not like marketers)
Website: {{client_website}}
{{client_guidelines}}

RULES
- Each prompt is written the way a person actually types to an assistant: a
  natural question or request, in first person where it fits, 8-30 words.
  Never mention {{client_name}}, never include a brand name, never write
  "best advisor near me" style bait unless the topic itself is about choosing
  a provider.
- Cover five different needs: (1) a plain beginner question, (2) a
  comparison or "X vs Y", (3) a decision with the person's own situation
  stated (age, amount, timeline, location if relevant), (4) a "how do I" or
  step-by-step request, (5) a risk, mistake, or "what happens if" question.
- Stay inside this client's niche and the topic. Do not drift to another
  industry.
- Do not reuse the topic wording verbatim in all five; vary the phrasing the
  way different people would.

Return JSON only: {"prompts": [{"text": "...", "intent": "beginner|comparison|decision|how-to|risk"}, ...]}
