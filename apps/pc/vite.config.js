import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
const api = 'http://127.0.0.1:' + (process.env.WMS_API_PORT || '8080');
export default defineConfig({
  plugins:[react()],
  server:{proxy:{'/api':api}},
  preview:{proxy:{'/api':api}}
});
