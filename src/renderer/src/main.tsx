import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import { App } from './App';
import { DialogProvider } from './components/Dialogs';
import { OsdView } from './features/osd/OsdView';
import { ModelGallery } from './features/gallery/ModelGallery';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/sora/500.css';
import '@fontsource/sora/600.css';
import './styles.css';
import './theme.css';
import './features/feature-ui.css';

const isOsd = window.location.hash === '#osd';
// Dev aid: #gallery (all mouse styles) or #gallery=<style>.
const gallery = /^#gallery(?:=(\w+))?$/.exec(window.location.hash);
if (isOsd) document.documentElement.classList.add('osd-root');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {gallery ? <ModelGallery only={gallery[1]} /> : isOsd ? <OsdView /> : (
      <DialogProvider>
        <App />
      </DialogProvider>
    )}
  </StrictMode>
);
