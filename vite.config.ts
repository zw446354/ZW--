
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  // 关键：设置为相对路径，确保在虚拟主机子目录或根目录都能加载资源
  base: './', 
  define: {
    // 防止代码中出现的 process.env 报错
    'process.env': {} 
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets', // 明确指定资源文件夹
    emptyOutDir: true,
  }
})
