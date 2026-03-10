const express = require('express');
const app = express();
const Anthropic = require('@anthropic-ai/sdk').default;
const port = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static('public'));
app.set('view engine', 'ejs');

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const SYSTEM_PROMPT = `You are a professional film production coordinator. When given a voice transcript describing production details, extract and format a complete call sheet as structured JSON.

Extract as much detail as possible. For any field not mentioned, use null or an empty array.

Return ONLY valid JSON in this exact structure:
{
  "production": {
    "title": "string",
    "date": "string",
    "callTime": "string",
    "wrapTime": "string",
    "director": "string",
    "producer": "string",
    "lineProducer": "string",
    "location": "string",
    "address": "string",
    "nearestHospital": "string",
    "parkingNotes": "string"
  },
  "scenes": [
    {
      "number": "string",
      "description": "string",
      "location": "string",
      "cast": ["string"],
      "pages": "string",
      "notes": "string"
    }
  ],
  "cast": [
    {
      "name": "string",
      "role": "string",
      "callTime": "string",
      "makeup": "string",
      "onSet": "string",
      "notes": "string"
    }
  ],
  "crew": [
    {
      "department": "string",
      "members": [
        { "name": "string", "role": "string", "callTime": "string" }
      ]
    }
  ],
  "equipment": ["string"],
  "catering": {
    "breakfast": "string",
    "lunch": "string",
    "notes": "string"
  },
  "emergencyContacts": [
    { "name": "string", "role": "string", "phone": "string" }
  ],
  "generalNotes": ["string"]
}`;

app.get('/', (req, res) => {
  res.render('index');
});

// SSE streaming endpoint
app.post('/api/generate-callsheet', async (req, res) => {
  const { transcript } = req.body;

  if (!transcript || transcript.trim().length === 0) {
    return res.status(400).json({ error: 'Transcript is required' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  try {
    const stream = client.messages.stream({
      model: 'claude-opus-4-6',
      max_tokens: 4096,
      thinking: { type: 'adaptive' },
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: `Please generate a call sheet from this voice transcript:\n\n"${transcript}"`
        }
      ]
    });

    let fullText = '';

    for await (const event of stream) {
      if (
        event.type === 'content_block_delta' &&
        event.delta.type === 'text_delta'
      ) {
        fullText += event.delta.text;
        res.write(`data: ${JSON.stringify({ chunk: event.delta.text })}\n\n`);
      }
    }

    res.write(`data: ${JSON.stringify({ done: true, full: fullText })}\n\n`);
    res.end();
  } catch (err) {
    let message = 'Failed to generate call sheet';
    if (err instanceof Anthropic.AuthenticationError) {
      message = 'Invalid API key — set ANTHROPIC_API_KEY environment variable';
    } else if (err instanceof Anthropic.RateLimitError) {
      message = 'Rate limit reached — please try again shortly';
    } else if (err instanceof Anthropic.APIError) {
      message = `API error (${err.status}): ${err.message}`;
    }
    res.write(`data: ${JSON.stringify({ error: message })}\n\n`);
    res.end();
  }
});

app.listen(port, () => {
  console.log(`Voice Call Sheet Generator running on port ${port}`);
});
