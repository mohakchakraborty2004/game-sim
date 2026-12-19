import 'dotenv/config';
import { createApp, isMockApisEnabled } from './app.js';
import {
  DEFAULT_CLAUDE_MUTATION_MODEL,
  DEFAULT_CLAUDE_VISION_MODEL,
} from './aiClients.js';

const PORT = Number(process.env.PORT) || 8787;
const HOST = process.env.HOST || '0.0.0.0';
const app = createApp();

app.listen(PORT, HOST, () => {
  const claudeReady = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  const mockApis = isMockApisEnabled(process.env);
  const visionModel = process.env.CLAUDE_VISION_MODEL?.trim() || DEFAULT_CLAUDE_VISION_MODEL;
  const mutationModel = process.env.CLAUDE_MUTATION_MODEL?.trim() || DEFAULT_CLAUDE_MUTATION_MODEL;

  console.log(`\n🎮 Snap & Play Shared API listening on http://${HOST}:${PORT}`);
  console.log(`   Local URL:      http://localhost:${PORT}`);
  console.log(
    `   Claude Vision:  ${mockApis ? `MOCK_APIS=1 (${visionModel})` : claudeReady ? `configured (${visionModel})` : 'missing ANTHROPIC_API_KEY'}`,
  );
  console.log(
    `   Claude Mutator: ${mockApis ? `MOCK_APIS=1 (${mutationModel})` : claudeReady ? `configured (${mutationModel})` : 'missing ANTHROPIC_API_KEY'}\n`,
  );
});
