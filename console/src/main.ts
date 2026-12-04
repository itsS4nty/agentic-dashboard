import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import { createApp } from 'vue';
import App from './App.vue';
import './styles.css';
import { startLive } from './live.ts';
import { applySavedTheme } from './ui/theme.ts';

// Before mounting: the console is already painted with the saved theme, no flicker.
applySavedTheme();
startLive();
createApp(App).mount('#app');
