import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base: './' 让构建产物同时兼容 GitHub Pages 子路径 (/family-tree/)、根域名与本地预览
export default defineConfig({
  base: './',
  plugins: [react()],
});
