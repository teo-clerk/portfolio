import { useState, lazy, Suspense } from 'react';
import SpaceDeck from './intro/SpaceDeck';
import { readDeepLink } from './intro/introState';
import { getIntroMode, getSceneQuality, SCENE_FALLBACK_KEY } from './intro/scenePolicy';
import { resolveDeepLink } from './commands/deepLink';
import { getDeviceTier } from './utils/deviceTier';
import { readStorage } from './utils/storage';
import { SpeedInsights } from "@vercel/speed-insights/react";
import { Analytics } from "@vercel/analytics/react";

// Non-critical, so it never blocks the first paint.
const CustomCursor = lazy(() => import('./components/CustomCursor'));

/** A `?cmd=` link is written by a third party; resolveDeepLink is the allow-list. */
const readInitialCommand = () => {
  try {
    return resolveDeepLink(readDeepLink(window.location.search));
  } catch {
    return null; // location unavailable: a plain visit
  }
};

function App() {
  const [tier] = useState(getDeviceTier);
  const [initialCommand] = useState(readInitialCommand);
  // The live scene gave up in this tab before (too slow): keep the still image.
  const [mode] = useState(() => getIntroMode(tier, { hasFailed: readStorage('sessionStorage', SCENE_FALLBACK_KEY) === 'true' }));

  return (
    <div className="app-container">
      {/* Hidden on touch devices */}
      <Suspense fallback={null}>
        <CustomCursor />
      </Suspense>

      <SpaceDeck mode={mode} quality={getSceneQuality(tier)} initialCommand={initialCommand} />

      <SpeedInsights />
      <Analytics />
    </div>
  );
}

export default App;
