import { useEffect, useMemo, useState } from 'react';
import type { HealthResponse, LevelBlueprint } from '../../shared/types';
import { CaptureStage } from './components/CaptureStage';
import { CompatibilityBanner } from './components/CompatibilityBanner';
import { PlayStage } from './components/PlayStage';
import { fetchHealth } from './lib/api';
import { detectBrowserSupport } from './lib/browserSupport';

interface ActiveSession {
  imageDataUrl: string;
  blueprint: LevelBlueprint;
  sceneName: string;
}

export function App() {
  const [session, setSession] = useState<ActiveSession | null>(null);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const browserSupport = useMemo(() => detectBrowserSupport(), []);

  useEffect(() => {
    let active = true;
    void fetchHealth()
      .then((h) => {
        if (active) setHealth(h);
      })
      .catch(() => {
        // Non-blocking if backend is starting up
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="arcade-grid-bg min-h-screen text-slate-100">
      <div className="pt-3">
        <CompatibilityBanner support={browserSupport} />
      </div>

      {session ? (
        <PlayStage
          imageDataUrl={session.imageDataUrl}
          blueprint={session.blueprint}
          sceneName={session.sceneName}
          onBack={() => setSession(null)}
        />
      ) : (
        <CaptureStage
          health={health}
          onStartPlay={(imageDataUrl, blueprint, sceneName) =>
            setSession({
              imageDataUrl,
              blueprint,
              sceneName: sceneName || blueprint.themeName,
            })
          }
        />
      )}
    </div>
  );
}

export default App;
