export const ALLOWED_GENDERS = new Set(['通用', '男孩', '女孩']);

export const ALLOWED_STYLES = new Set([
  '文雅', '大气', '现代', '古典', '自然',
  '简约', '诗意', '温婉', '豪迈', '清新',
  '诗经', '楚辞', '唐诗宋词',
]);

export const ALLOWED_SEASONS = new Set(['春', '夏', '秋', '冬']);

export const ALLOWED_FIXED_POSITIONS = new Set(['start', 'end']);

const COMMON_SURNAMES_HINT = [
  '王','李','张','刘','陈','杨','赵','黄','周','吴','徐','孙','马','胡','朱','郭','何','林','罗','高',
  '梁','郑','谢','宋','唐','韩','曹','许','邓','冯','萧','程','蔡','彭','潘','袁','于','董','余','苏',
  '叶','吕','魏','蒋','田','杜','丁','沈','姜','范','江','傅','钟','卢','汪','戴','崔','任','陆','廖',
  '姚','方','金','邱','夏','谭','韦','贾','邹','石','熊','孟','秦','阎','薛','侯','雷','白','龙','段',
];

const SEASON_IMAGERY = {
  春: '春季意象（如新芽、清风、和煦、明媚、兰蕙）',
  夏: '夏季意象（如清荷、繁星、碧水、朗照、长夏）',
  秋: '秋季意象（如清秋、明月、桂香、澄澈、云阔）',
  冬: '冬季意象（如瑞雪、松柏、暖阳、霁色、清晏）',
};

function keepChineseOnly(text, maxLength) {
  if (typeof text !== 'string') return '';
  const cleaned = text.replace(/[^\u4e00-\u9fa5]/g, '');
  return cleaned.slice(0, maxLength);
}

function sanitizeWish(text) {
  if (typeof text !== 'string') return '';
  return text
    .replace(/[^\u4e00-\u9fa5，。、！？\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 30);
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

  const preferredStyles = Array.isArray(body.preferredStyles)
    ? [...new Set(body.preferredStyles.filter((s) => ALLOWED_STYLES.has(s) && !excludedStyles.includes(s)))].slice(0, 4)
    : [];

  const rawMonth = Number.parseInt(String(body.birthMonth ?? ''), 10);
  const birthMonth = Number.isFinite(rawMonth) && rawMonth >= 1 && rawMonth <= 12
    ? rawMonth
    : null;

  const birthSeason = ALLOWED_SEASONS.has(body.birthSeason) ? body.birthSeason : '';

  const rawLength = Number.parseInt(String(body.nameLength ?? 2), 10);
  const nameLength = rawLength === 1 ? 1 : 2;

  const fixedChar = nameLength === 2 ? keepChineseOnly(body.fixedChar || '', 1) : '';
  const fixedPosition = ALLOWED_FIXED_POSITIONS.has(body.fixedPosition)
    ? body.fixedPosition
    : 'start';

  const avoidChars = [...new Set([...keepChineseOnly(body.avoidChars || '', 6)])].join('');
  const wish = sanitizeWish(body.wish || '');
  const stream = body.stream !== false;

  return {
    surname,
    gender,
    count,
    excludedNames,
    excludedGivenNames,
    excludedStyles,
    preferredStyles,
    birthSeason,
    birthMonth,
    nameLength,
    fixedChar,
    fixedPosition,
    avoidChars,
    wish,
    stream,
  };
}

function inferSeasonFromMonth(month) {
  if (!month) return '';
  if (month >= 3 && month <= 5) return '春';
  if (month >= 6 && month <= 8) return '夏';
  if (month >= 9 && month <= 11) return '秋';
  return '冬';
}

export function buildNamingMessages(payload) {
  const availableStyles = [...ALLOWED_STYLES].filter(
    (style) => !payload.excludedStyles.includes(style)
  );
  const stylePool = payload.preferredStyles.length > 0
    ? payload.preferredStyles
    : (availableStyles.length > 0 ? availableStyles : [...ALLOWED_STYLES]);

  const sampleName = payload.nameLength === 1
    ? '{"name":"澄","pinyin":"chéng","charAnalysis":"澄：清澈明净，心境澄明","meaning":"清澈透亮，明辨笃行","gender":"通用","style":"清新","poem":"出自《岳阳楼记》","score":92}'
    : '{"name":"安澜","pinyin":"ān lán","charAnalysis":"安：平安；澜：波澜","meaning":"波澜不惊，安然自若","gender":"通用","style":"文雅","poem":"出自《岳阳楼记》","score":92}';

  const lines = [
    `请生成 ${payload.count} 个中文名字，不含姓氏，每个名字严格为 ${payload.nameLength} 个字。`,
    '返回严格 JSON，不要 Markdown 代码块，不要任何多余解释。',
    `格式：{"names":[${sampleName}]}`,
    `要求：pinyin 为该名字的带声调拼音（仅名字部分），寓意积极健康、朗朗上口，评分 60-99，风格从 ${stylePool.join('/')} 中选，性别为男孩/女孩/通用。`,
    `名字首字尽量避免常见姓氏：${COMMON_SURNAMES_HINT.join('、')}。`,
  ];

  if (payload.surname) {
    lines.push(`姓氏为“${payload.surname}”，名字中不能出现“${payload.surname}”中的任何字，且需与姓氏声调搭配自然、无不良谐音。`);
  }
  if (payload.gender && payload.gender !== '通用') {
    lines.push(`性别倾向：${payload.gender}。`);
  }
  if (payload.preferredStyles.length > 0) {
    lines.push(`重点契合以下风格：${payload.preferredStyles.join('、')}。`);
  }
  if (payload.fixedChar && payload.nameLength === 2) {
    const posLabel = payload.fixedPosition === 'end' ? '尾字（第二个字）' : '首字（第一个字）';
    lines.push(`固定辈分字要求：每个名字的${posLabel}必须为“${payload.fixedChar}”。`);
  }
  if (payload.avoidChars) {
    lines.push(`避讳字要求：名字中绝对不能出现以下任何字：${[...payload.avoidChars].join('、')}。`);
  }

  const effectiveSeason = payload.birthSeason || inferSeasonFromMonth(payload.birthMonth);
  if (payload.birthMonth || effectiveSeason) {
    const monthPart = payload.birthMonth ? `${payload.birthMonth}月出生，` : '';
    const seasonPart = effectiveSeason ? SEASON_IMAGERY[effectiveSeason] : '';
    lines.push(`自然时节灵感：${monthPart}可适度融入${seasonPart}，自然雅致，切忌生硬拼凑。`);
  }
  if (payload.wish) {
    lines.push(`父母寄托与期许：${payload.wish}。`);
  }
  if (payload.excludedNames.length > 0) {
    lines.push(`以下完整姓名已出现或被排除，勿重复：${payload.excludedNames.join('、')}。`);
  }
  if (payload.excludedGivenNames.length > 0) {
    lines.push(`以下名字已用过，勿重复：${payload.excludedGivenNames.join('、')}。`);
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
