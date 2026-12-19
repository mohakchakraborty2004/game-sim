import 'dotenv/config';
import { createApp } from './app.js';
import {
  DEFAULT_CLAUDE_MUTATION_MODEL,
  DEFAULT_CLAUDE_VISION_MODEL,
} from './aiClients.js';

const PORT = Number(process.env.PORT) || 3001;
const app = createApp();

app.listen(PORT, 'localhost', () => {
  const claudeReady = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  const mockMode = process.env.MOCK_AI === 'true';
  const visionModel = process.env.CLAUDE_VISION_MODEL?.trim() || DEFAULT_CLAUDE_VISION_MODEL;
  const mutationModel = process.env.CLAUDE_MUTATION_MODEL?.trim() || DEFAULT_CLAUDE_MUTATION_MODEL;

  console.log(`\n🎮 Snap & Play API running at http://localhost:${PORT}`);
  console.log(
    `   Claude Vision: ${mockMode ? `MOCK MODE (${visionModel})` : claudeReady ? `configured (${visionModel})` : 'missing ANTHROPIC_API_KEY'}`,
  );
  console.log(
    `   Claude Mutator: ${mockMode ? `MOCK MODE (${mutationModel})` : claudeReady ? `configured (${mutationModel})` : 'missing ANTHROPIC_API_KEY'}\n`,
  );
});
