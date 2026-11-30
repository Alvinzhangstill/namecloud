// ============================================
// 公开前端配置文件（可安全提交到 GitHub）
// ⚠️ 前端严禁存放任何大模型 API Key！
// 所有取名请求均发送至你自己的阿里云 ECS 后端代理服务
// ============================================

(function () {
  // 部署到 GitHub Pages 时，由 GitHub Actions Variables（vars.API_BASE_URL）替换下方占位符
  // 例如：https://api.yourdomain.com（末尾不带斜杠）
  const INJECTED_API_BASE_URL = '__API_BASE_URL__';

  function resolveApiBaseUrl() {
    if (typeof window !== 'undefined' && window.__NAMECLOUD_API_BASE_URL__) {
      return String(window.__NAMECLOUD_API_BASE_URL__).replace(/\/+$/, '');
    }

    if (INJECTED_API_BASE_URL && INJECTED_API_BASE_URL !== '__API_BASE_URL__') {
      return INJECTED_API_BASE_URL.replace(/\/+$/, '');
    }

    if (typeof location !== 'undefined') {
      // 本地开发默认连接本机 Node 代理服务
      if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
        return location.port === '8787' ? '' : 'http://127.0.0.1:8787';
      }
      // 直接部署在你自己的 ECS 同域名下时，使用同源相对路径 /api/...
      if (!location.hostname.endsWith('github.io')) {
        return '';
      }
    }

    // 在 GitHub Pages 上尚未配置 vars.API_BASE_URL 时返回 null，由前端给出友好提示
    return null;
  }

  const CONFIG = {
    API_BASE_URL: resolveApiBaseUrl(),
    // 每次生成名字数量
    NAMES_COUNT: 12,
  };

  if (typeof window !== 'undefined') {
    window.CONFIG = CONFIG;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.CONFIG = CONFIG;
  }
})();
