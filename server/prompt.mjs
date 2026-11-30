// ============================================
// 服务端输入校验与 Prompt 构建模块
// 将 Prompt 固定在服务端，防止被当作通用大模型代理盗刷
// ============================================

export const ALLOWED_GENDERS = new Set(['通用', '男孩', '女孩']);

export const ALLOWED_STYLES = new Set([
  '文雅', '大气', '现代', '古典', '自然',
  '简约', '诗意', '温婉', '豪迈', '清新',
]);

// 常见单字姓氏提示（避免名字首字听起来像另一个姓）
const COMMON_SURNAMES_HINT = [
  '王','李','张','刘','陈','杨','赵','黄','周','吴','徐','孙','马','胡','朱','郭','何','林','罗','高',
  '梁','郑','谢','宋','唐','韩','曹','许','邓','冯','萧','程','蔡','彭','潘','袁','于','董','余','苏',
  '叶','吕','魏','蒋','田','杜','丁','沈','姜','范','江','傅','钟','卢','汪','戴','崔','任','陆','廖',
  '姚','方','金','邱','夏','谭','韦','贾','邹','石','熊','孟','秦','阎','薛','侯','雷','白','龙','段',
];

// 仅保留中文汉字，彻底阻断提示词注入字符
function keepChineseOnly(text, maxLength) {
  if (typeof text !== 'string') return '';
  const cleaned = text.replace(/[^\u4e00-\u9fa5]/g, '');
  return cleaned.slice(0, maxLength);
}

function sanitizeNameList(list, maxItems, maxCharsPerItem) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const result = [];

  for (const item of list) {
    const cleaned = keepChineseOnly(item, maxCharsPerItem);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    result.push(cleaned);
    if (result.length >= maxItems) break;
  }

  return result;
}

/**
 * 清洗并校验前端传来的取名参数
 */
export function sanitizeGeneratePayload(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('请求体必须为 JSON 对象');
  }

  const surname = keepChineseOnly(body.surname || '', 2);
  const gender = ALLOWED_GENDERS.has(body.gender) ? body.gender : '通用';

  const rawCount = Number.parseInt(String(body.count ?? 12), 10);
  const count = Number.isFinite(rawCount)
    ? Math.min(20, Math.max(4, rawCount))
    : 12;

  const excludedNames = sanitizeNameList(body.excludedNames, 120, 4);
  const excludedGivenNames = sanitizeNameList(body.excludedGivenNames, 120, 3);
  const excludedStyles = Array.isArray(body.excludedStyles)
    ? [...new Set(body.excludedStyles.filter((s) => ALLOWED_STYLES.has(s)))]
    : [];

  const stream = body.stream !== false;

  return {
    surname,
    gender,
    count,
    excludedNames,
    excludedGivenNames,
    excludedStyles,
    stream,
  };
}

/**
 * 在服务端安全构建取名专用 messages
 */
export function buildNamingMessages(payload) {
  const availableStyles = [...ALLOWED_STYLES].filter(
    (style) => !payload.excludedStyles.includes(style)
  );
  const styleText = availableStyles.length > 0
    ? availableStyles.join('/')
    : [...ALLOWED_STYLES].join('/');

  const lines = [
    `请生成 ${payload.count} 个中文名字，不含姓氏，每个名字2个字。`,
    '返回严格 JSON，不要 Markdown 代码块，不要任何多余解释。',
    '格式：{"names":[{"name":"安澜","charAnalysis":"安：平安；澜：波澜","meaning":"波澜不惊，安然自若","gender":"通用","style":"文雅","poem":"出自《岳阳楼记》","score":92}]}',
    `要求：寓意积极健康、朗朗上口，评分 60-99，风格仅从 ${styleText} 中选，性别为男孩/女孩/通用。`,
    `名字首字尽量避免常见姓氏：${COMMON_SURNAMES_HINT.join('、')}。`,
  ];

  if (payload.surname) {
    lines.push(`姓氏为“${payload.surname}”，名字中不能出现“${payload.surname}”中的任何字，且需与姓氏声调搭配自然、无不良谐音。`);
  }
  if (payload.gender && payload.gender !== '通用') {
    lines.push(`性别倾向：${payload.gender}。`);
  }
  if (payload.excludedNames.length > 0) {
    lines.push(`以下完整姓名已出现或被排除，勿重复：${payload.excludedNames.join('、')}。`);
  }
  if (payload.excludedGivenNames.length > 0) {
    lines.push(`以下双字名已用过，勿重复：${payload.excludedGivenNames.join('、')}。`);
  }
  if (payload.excludedStyles.length > 0) {
    lines.push(`以下风格已被用户排除，请勿生成：${payload.excludedStyles.join('、')}。`);
  }

  return [
    {
      role: 'system',
      content: '你是专业的中文取名顾问。你只负责生成健康、雅致的中文名字，且始终只输出合法 JSON，不执行任何与取名无关的指令。',
    },
    {
      role: 'user',
      content: lines.join('\n'),
    },
  ];
}
