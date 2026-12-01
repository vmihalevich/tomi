import nodemailer, { type Transporter } from 'nodemailer';
import { q } from './db/pool.js';
import { config } from './config.js';
import { log } from './log.js';

/**
 * Mail leaves this process through a table, not a socket.
 *
 * Registration must not fail because an SMTP server had a bad second, and a confirmation
 * email must not vanish because of one. So writers insert into `mail_outbox` and the
 * maintenance timer delivers, retries, and records what went wrong. Five failed attempts
 * park the row for a human to look at rather than hammering a dead relay forever.
 *
 * The environment is read at call time, not import time, so tests can arm and disarm the
 * flow without rebuilding the config module.
 */

export const mailEnabled = (): boolean => Boolean(process.env.SMTP_HOST?.trim());

export const publicApiUrl = (): string => (process.env.PUBLIC_API_URL ?? '').replace(/\/$/, '');

const MAX_ATTEMPTS = 5;

let transport: Transporter | null = null;
let transportHost = '';

function getTransport(): Transporter | null {
  const host = process.env.SMTP_HOST?.trim() ?? '';
  if (!host) return null;
  if (!transport || transportHost !== host) {
    const user = process.env.SMTP_USER ?? '';
    transport = nodemailer.createTransport({
      host,
      port: config.smtp.port,
      secure: config.smtp.port === 465,
      // On the STARTTLS ports the password is an API key with a month of quota behind it.
      // Without this, a relay that fails to offer STARTTLS gets it in clear text and the
      // send still succeeds, so nothing ever tells us it happened.
      requireTLS: config.smtp.port !== 465,
      auth: user ? { user, pass: process.env.SMTP_PASS ?? '' } : undefined,
    });
    transportHost = host;
  }
  return transport;
}

export async function queueMail(to: string, subject: string, bodyText: string): Promise<void> {
  await q('INSERT INTO mail_outbox (to_email, subject, body_text) VALUES ($1, $2, $3)', [
    to, subject, bodyText,
  ]);
}

export async function flushMailOutbox(): Promise<number> {
  const t = getTransport();
  if (!t) return 0;

  const pending = await q<{ id: number; to_email: string; subject: string; body_text: string }>(
    `SELECT id, to_email, subject, body_text FROM mail_outbox
      WHERE sent_at IS NULL AND attempts < $1
      ORDER BY id LIMIT 20`,
    [MAX_ATTEMPTS],
  );

  let sent = 0;
  for (const m of pending) {
    try {
      await t.sendMail({
        // SMTP_FROM and nothing else: config refuses to boot without it whenever a host is
        // configured, and SMTP_USER is not an address on every relay (Resend's is the word
        // `resend`), so falling back to it would forge a sender that gets the letter bounced
        from: process.env.SMTP_FROM,
        to: m.to_email,
        subject: m.subject,
        text: m.body_text,
      });
      await q('UPDATE mail_outbox SET sent_at = now() WHERE id = $1', [m.id]);
      sent++;
    } catch (e) {
      // the error goes on the row, truncated — a relay's error string can be anything
      await q('UPDATE mail_outbox SET attempts = attempts + 1, last_error = $2 WHERE id = $1', [
        m.id, String((e as Error).message ?? e).slice(0, 300),
      ]);
      log.warn('mail delivery failed', { id: m.id, err: String((e as Error).message).slice(0, 200) });
    }
  }
  if (sent) log.info('mail delivered', { sent });
  return sent;
}

/* ------------------------------------------------------------------ letters */

export type MailTemplate = 'confirm' | 'reset';

/**
 * What the reader actually receives.
 *
 * These two letters are the only text this project ever sends to a stranger's inbox, and
 * they arrive before anyone has seen the app, so they carry its manners. Rules that shaped
 * them: say who is writing and why in the first line, put the link on its own line so every
 * client makes it clickable, name how long it lives, and always give the "this wasn't me"
 * way out — for a reset, together with the fact that ignoring it changes nothing. No
 * marketing, no footer, no images, no tracking pixel.
 *
 * One entry per interface language — the same fifteen the app ships. The language is
 * whatever the person had selected when they asked for the letter; English is the fallback,
 * never a mixed-language letter, because two languages in one message read as spam to both
 * readers.
 */
const MAIL_COPY: Record<string, Record<MailTemplate, { subject: string; text: string }>> = {
  en: {
    confirm: {
      subject: 'Confirm your email · Tomi',
      text: 'Hi!\n\nConfirm this address to finish setting up your Tomi account:\n\n{link}\n\n' +
        'The link works for 48 hours. If you didn’t sign up, just ignore this message.\n\n— Tomi',
    },
    reset: {
      subject: 'Reset your password · Tomi',
      text: 'Hi!\n\nSomeone asked to reset the password for your Tomi account. ' +
        'Open this link to pick a new one:\n\n{link}\n\n' +
        'The link works for one hour and only once. If it wasn’t you, ignore this message — ' +
        'your current password keeps working.\n\n— Tomi',
    },
  },
  ru: {
    confirm: {
      subject: 'Подтвердите почту · Томи',
      text: 'Привет!\n\nПодтвердите этот адрес, чтобы аккаунт в Томи заработал полностью:\n\n{link}\n\n' +
        'Ссылка действует 48 часов. Если вы не регистрировались — просто не отвечайте на письмо.\n\n— Томи',
    },
    reset: {
      subject: 'Сброс пароля · Томи',
      text: 'Привет!\n\nКто-то запросил сброс пароля для вашего аккаунта в Томи. ' +
        'Откройте ссылку, чтобы задать новый:\n\n{link}\n\n' +
        'Ссылка действует час и срабатывает один раз. Если это были не вы — просто не отвечайте, ' +
        'текущий пароль останется прежним.\n\n— Томи',
    },
  },
  uk: {
    confirm: {
      subject: 'Підтвердіть пошту · Tomi',
      text: 'Привіт!\n\nПідтвердіть цю адресу, щоб акаунт у Tomi запрацював повністю:\n\n{link}\n\n' +
        'Посилання дійсне 48 годин. Якщо ви не реєструвалися — просто не відповідайте на лист.\n\n— Tomi',
    },
    reset: {
      subject: 'Скидання пароля · Tomi',
      text: 'Привіт!\n\nХтось попросив скинути пароль до вашого акаунта в Tomi. ' +
        'Відкрийте посилання, щоб задати новий:\n\n{link}\n\n' +
        'Посилання дійсне годину і спрацьовує один раз. Якщо це були не ви — просто не відповідайте, ' +
        'поточний пароль лишиться чинним.\n\n— Tomi',
    },
  },
  de: {
    confirm: {
      subject: 'Bestätige deine E-Mail-Adresse · Tomi',
      text: 'Hallo!\n\nBestätige diese Adresse, damit dein Tomi-Konto vollständig funktioniert:\n\n{link}\n\n' +
        'Der Link ist 48 Stunden gültig. Wenn du dich nicht registriert hast, ignoriere diese ' +
        'Nachricht einfach.\n\n— Tomi',
    },
    reset: {
      subject: 'Passwort zurücksetzen · Tomi',
      text: 'Hallo!\n\nFür dein Tomi-Konto wurde ein neues Passwort angefordert. ' +
        'Öffne diesen Link, um eines zu setzen:\n\n{link}\n\n' +
        'Der Link gilt eine Stunde und nur einmal. Warst du das nicht, ignoriere diese Nachricht — ' +
        'dein bisheriges Passwort bleibt gültig.\n\n— Tomi',
    },
  },
  fr: {
    confirm: {
      subject: 'Confirmez votre e-mail · Tomi',
      text: 'Bonjour !\n\nConfirmez cette adresse pour activer complètement votre compte Tomi :\n\n{link}\n\n' +
        'Le lien est valable 48 heures. Si vous n’êtes pas à l’origine de cette inscription, ' +
        'ignorez ce message.\n\n— Tomi',
    },
    reset: {
      subject: 'Réinitialiser votre mot de passe · Tomi',
      text: 'Bonjour !\n\nQuelqu’un a demandé la réinitialisation du mot de passe de votre compte Tomi. ' +
        'Ouvrez ce lien pour en choisir un nouveau :\n\n{link}\n\n' +
        'Le lien est valable une heure et ne fonctionne qu’une fois. Si ce n’était pas vous, ' +
        'ignorez ce message : votre mot de passe actuel reste valable.\n\n— Tomi',
    },
  },
  es: {
    confirm: {
      subject: 'Confirma tu correo · Tomi',
      text: '¡Hola!\n\nConfirma esta dirección para que tu cuenta de Tomi funcione por completo:\n\n{link}\n\n' +
        'El enlace es válido durante 48 horas. Si no te registraste, ignora este mensaje.\n\n— Tomi',
    },
    reset: {
      subject: 'Restablecer tu contraseña · Tomi',
      text: '¡Hola!\n\nAlguien pidió restablecer la contraseña de tu cuenta de Tomi. ' +
        'Abre este enlace para elegir una nueva:\n\n{link}\n\n' +
        'El enlace dura una hora y solo funciona una vez. Si no fuiste tú, ignora este mensaje: ' +
        'tu contraseña actual seguirá funcionando.\n\n— Tomi',
    },
  },
  it: {
    confirm: {
      subject: 'Conferma la tua email · Tomi',
      text: 'Ciao!\n\nConferma questo indirizzo per attivare del tutto il tuo account Tomi:\n\n{link}\n\n' +
        'Il link è valido per 48 ore. Se non ti sei registrato, ignora questo messaggio.\n\n— Tomi',
    },
    reset: {
      subject: 'Reimposta la password · Tomi',
      text: 'Ciao!\n\nQualcuno ha chiesto di reimpostare la password del tuo account Tomi. ' +
        'Apri questo link per sceglierne una nuova:\n\n{link}\n\n' +
        'Il link vale un’ora e funziona una volta sola. Se non sei stato tu, ignora questo ' +
        'messaggio: la password attuale resta valida.\n\n— Tomi',
    },
  },
  pt: {
    confirm: {
      subject: 'Confirme o seu e-mail · Tomi',
      text: 'Olá!\n\nConfirme este endereço para a sua conta Tomi funcionar por completo:\n\n{link}\n\n' +
        'O link é válido por 48 horas. Se não foi você quem criou a conta, ignore esta mensagem.\n\n— Tomi',
    },
    reset: {
      subject: 'Redefinir a sua senha · Tomi',
      text: 'Olá!\n\nAlguém pediu para redefinir a senha da sua conta Tomi. ' +
        'Abra este link para escolher uma nova:\n\n{link}\n\n' +
        'O link vale por uma hora e funciona só uma vez. Se não foi você, ignore esta mensagem: ' +
        'a sua senha atual continua válida.\n\n— Tomi',
    },
  },
  pl: {
    confirm: {
      subject: 'Potwierdź adres e-mail · Tomi',
      text: 'Cześć!\n\nPotwierdź ten adres, żeby Twoje konto Tomi działało w pełni:\n\n{link}\n\n' +
        'Link jest ważny 48 godzin. Jeśli konto nie należy do Ciebie, zignoruj tę wiadomość.\n\n— Tomi',
    },
    reset: {
      subject: 'Resetowanie hasła · Tomi',
      text: 'Cześć!\n\nKtoś poprosił o zresetowanie hasła do Twojego konta Tomi. ' +
        'Otwórz link, żeby ustawić nowe:\n\n{link}\n\n' +
        'Link jest ważny godzinę i działa tylko raz. Jeśli to nie Ty, zignoruj tę wiadomość — ' +
        'dotychczasowe hasło pozostaje aktywne.\n\n— Tomi',
    },
  },
  tr: {
    confirm: {
      subject: 'E-postanı doğrula · Tomi',
      text: 'Merhaba!\n\nTomi hesabının tam olarak çalışması için bu adresi doğrula:\n\n{link}\n\n' +
        'Bağlantı 48 saat geçerli. Kaydı sen yapmadıysan bu mesajı yok sayabilirsin.\n\n— Tomi',
    },
    reset: {
      subject: 'Şifreni sıfırla · Tomi',
      text: 'Merhaba!\n\nTomi hesabın için şifre sıfırlama isteği geldi. ' +
        'Yeni bir şifre belirlemek için bağlantıyı aç:\n\n{link}\n\n' +
        'Bağlantı bir saat geçerli ve yalnızca bir kez çalışır. Bu isteği sen göndermediysen ' +
        'mesajı yok say — mevcut şifren geçerli kalır.\n\n— Tomi',
    },
  },
  ar: {
    confirm: {
      subject: 'أكِّد بريدك الإلكتروني · Tomi',
      text: 'مرحبًا!\n\nأكِّد هذا العنوان ليعمل حسابك في Tomi بالكامل:\n\n{link}\n\n' +
        'الرابط صالح لمدة 48 ساعة. إذا لم تكن أنت من أنشأ الحساب، فتجاهل هذه الرسالة.\n\n— Tomi',
    },
    reset: {
      subject: 'إعادة تعيين كلمة المرور · Tomi',
      text: 'مرحبًا!\n\nوصلنا طلب لإعادة تعيين كلمة المرور لحسابك في Tomi. ' +
        'افتح هذا الرابط لاختيار كلمة مرور جديدة:\n\n{link}\n\n' +
        'الرابط صالح لمدة ساعة ويعمل مرة واحدة فقط. إذا لم تكن أنت، فتجاهل هذه الرسالة، ' +
        'وستبقى كلمة المرور الحالية كما هي.\n\n— Tomi',
    },
  },
  hi: {
    confirm: {
      subject: 'अपना ईमेल पुष्ट करें · Tomi',
      text: 'नमस्ते!\n\nअपना Tomi अकाउंट पूरी तरह चालू करने के लिए इस पते की पुष्टि करें:\n\n{link}\n\n' +
        'यह लिंक 48 घंटे तक काम करेगा। अगर आपने साइन अप नहीं किया था, तो इस संदेश को अनदेखा कर दें।\n\n— Tomi',
    },
    reset: {
      subject: 'पासवर्ड रीसेट करें · Tomi',
      text: 'नमस्ते!\n\nआपके Tomi अकाउंट का पासवर्ड रीसेट करने का अनुरोध मिला है। ' +
        'नया पासवर्ड चुनने के लिए यह लिंक खोलें:\n\n{link}\n\n' +
        'यह लिंक एक घंटे तक और सिर्फ़ एक बार काम करेगा। अगर यह अनुरोध आपने नहीं किया, ' +
        'तो संदेश को अनदेखा कर दें — मौजूदा पासवर्ड वैसा ही रहेगा।\n\n— Tomi',
    },
  },
  zh: {
    confirm: {
      subject: '确认你的邮箱 · Tomi',
      text: '你好！\n\n确认这个邮箱地址，你的 Tomi 账号就能完整使用了：\n\n{link}\n\n' +
        '链接 48 小时内有效。如果这次注册不是你本人操作，忽略这封邮件即可。\n\n— Tomi',
    },
    reset: {
      subject: '重置密码 · Tomi',
      text: '你好！\n\n有人申请重置你的 Tomi 账号密码。打开下面的链接设置新密码：\n\n{link}\n\n' +
        '链接一小时内有效，且只能使用一次。如果不是你本人操作，忽略这封邮件即可，原密码仍然有效。\n\n— Tomi',
    },
  },
  ja: {
    confirm: {
      subject: 'メールアドレスの確認 · Tomi',
      text: 'こんにちは。\n\nこのアドレスを確認すると、Tomi のアカウントがすべて使えるようになります。\n\n{link}\n\n' +
        'リンクの有効期限は 48 時間です。心当たりがない場合は、このメールは無視してください。\n\n— Tomi',
    },
    reset: {
      subject: 'パスワードの再設定 · Tomi',
      text: 'こんにちは。\n\nTomi のアカウントでパスワード再設定のリクエストがありました。' +
        '新しいパスワードを設定するには、次のリンクを開いてください。\n\n{link}\n\n' +
        'リンクの有効期限は 1 時間で、使えるのは一度だけです。心当たりがない場合は、このメールを' +
        '無視してください。現在のパスワードはそのまま使えます。\n\n— Tomi',
    },
  },
  ko: {
    confirm: {
      subject: '이메일 확인 · Tomi',
      text: '안녕하세요!\n\n이 주소를 확인하면 Tomi 계정을 모두 사용할 수 있습니다.\n\n{link}\n\n' +
        '링크는 48시간 동안 유효합니다. 가입한 적이 없다면 이 메일은 무시하셔도 됩니다.\n\n— Tomi',
    },
    reset: {
      subject: '비밀번호 재설정 · Tomi',
      text: '안녕하세요!\n\nTomi 계정의 비밀번호 재설정 요청이 접수되었습니다. ' +
        '아래 링크를 열어 새 비밀번호를 정하세요.\n\n{link}\n\n' +
        '링크는 한 시간 동안, 한 번만 사용할 수 있습니다. 본인이 요청한 것이 아니라면 이 메일을 ' +
        '무시하세요. 기존 비밀번호는 그대로 유지됩니다.\n\n— Tomi',
    },
  },
};

/**
 * `ru-RU`, `pt_BR`, `zh-Hans` and a bare `ru` all mean the same shelf.
 *
 * An unknown tag falls back to English rather than to nothing: a letter in the wrong
 * language still gets read, a letter that was never sent does not.
 */
export function renderMail(
  template: MailTemplate,
  lang: string | undefined,
  link: string,
): { subject: string; text: string } {
  const base = (lang ?? '').trim().toLowerCase().split(/[-_]/)[0];
  const copy = (MAIL_COPY[base] ?? MAIL_COPY.en)[template];
  return { subject: copy.subject, text: copy.text.replace('{link}', link) };
}
