/**
 * Regras compartilhadas entre o servidor e a página (o React importa este mesmo arquivo):
 * a mesma mensagem aparece enquanto você digita e quando o servidor confere.
 */

/** Senhas muito usadas (vazamentos públicos e variações comuns em português). */
const COMMON = new Set(
  `123456 1234567 12345678 123456789 1234567890 12345678910 111111 000000 123123 654321 qwerty qwerty123 qwertyuiop
  abc123 abcd1234 password password1 password123 iloveyou admin admin123 root letmein welcome welcome1 monkey dragon
  football baseball master superman batman starwars trustno1 sunshine princess shadow michael jessica
  senha senha123 senha1234 senha12345 minhasenha mudar123 mudar@123 trocar123 brasil brasil123 brasil2026 flamengo
  corinthians palmeiras saopaulo vasco gremio internacional cruzeiro santos amor amorzinho deusefiel jesus jesus123
  familia familia123 meuamor teamo teamo123 felicidade sucesso vitoria gabriel lucas mariana camila 102030 101010
  121212 112233 147258 159753 147258369 789456 789456123 a1b2c3 1q2w3e 1q2w3e4r 1q2w3e4r5t qazwsx zaq12wsx
  abcdef abcdefg abcdefgh aaaaaa senhaforte senhasegura administrador usuario usuario123 teste teste123 teste@123`
    .split(/\s+/)
    .filter(Boolean),
);

export const PASSWORD = { min: 10, max: 128 };

export const normalizeEmail = (e) => String(e ?? '').trim().toLowerCase();
export const validEmail = (e) => e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

/** Devolve a mensagem do problema, ou null se a senha serve. */
export function checkPassword(password, { email = '', name = '' } = {}) {
  const p = String(password ?? '');
  if (!p) return 'Crie uma senha.';
  if (p.length < PASSWORD.min) return `Use pelo menos ${PASSWORD.min} caracteres (uma frase curta é mais fácil de lembrar).`;
  if (p.length > PASSWORD.max) return `Até ${PASSWORD.max} caracteres.`;
  const low = p.toLowerCase();
  if (new Set(p).size <= 3) return 'Senha repetitiva demais.';
  const bare = low.replace(/[^a-z0-9@]/g, '');
  const letters = low.replace(/[^a-z]/g, '');
  if (COMMON.has(low) || COMMON.has(bare) || COMMON.has(bare.replace(/\d+$/, '')) || (letters.length >= 4 && COMMON.has(letters))) return 'Essa senha é muito usada e está nas listas de vazamentos. Escolha outra.';
  const user = String(email).toLowerCase().split('@')[0];
  if (user.length >= 4 && low.includes(user)) return 'Não use seu e-mail na senha.';
  for (const part of String(name).toLowerCase().split(/\s+/)) if (part.length >= 4 && low.includes(part)) return 'Não use seu nome na senha.';
  if (/^(?:0123456789|1234567890|abcdefghij|qwertyuiop)/.test(low)) return 'Sequências do teclado são fáceis de adivinhar.';
  return null;
}

/** Força aproximada (0 a 4) para a barrinha: tamanho e variedade de caracteres. */
export function passwordStrength(password, ctx = {}) {
  const p = String(password ?? '');
  if (!p || checkPassword(p, ctx)) return p.length >= PASSWORD.min ? 1 : 0;
  let pool = 0;
  if (/[a-z]/.test(p)) pool += 26;
  if (/[A-Z]/.test(p)) pool += 26;
  if (/\d/.test(p)) pool += 10;
  if (/[^A-Za-z0-9]/.test(p)) pool += 33;
  const bits = p.length * Math.log2(Math.max(pool, 1));
  return bits >= 80 ? 4 : bits >= 60 ? 3 : 2;
}

/** "Chrome no Windows", "Safari no iPhone"… a partir do User-Agent. */
export function deviceLabel(ua = '') {
  const s = String(ua);
  const browser = /Edg\//.test(s) ? 'Edge' : /OPR\/|Opera/.test(s) ? 'Opera' : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : /curl|node|undici|python|axios|PostmanRuntime/i.test(s) ? 'Programa' : 'Navegador';
  const os = /iPhone/.test(s) ? 'iPhone' : /iPad/.test(s) ? 'iPad' : /Android/.test(s) ? 'Android' : /Windows/.test(s) ? 'Windows' : /Mac OS X|Macintosh/.test(s) ? 'macOS' : /Linux/.test(s) ? 'Linux' : 'sistema desconhecido';
  return `${browser} no ${os}`;
}
