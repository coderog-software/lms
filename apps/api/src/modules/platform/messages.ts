import type { Locale } from '@coderog/contracts';

interface Values {
  name: string;
  platform: string;
  organization: string;
  url: string;
  hours: number;
}

const TEXTS: Record<Locale, { subject: (v: Values) => string; text: (v: Values) => string }> = {
  en: {
    subject: (v) => `Open ${v.organization} on ${v.platform}`,
    text: (v) =>
      `Hello ${v.name},\n\nConfirm your email address and choose a password to open ${v.organization}:\n\n${v.url}\n\nThis link works once, for ${v.hours} hours. If you did not ask for it, you can ignore this email.`,
  },
  si: {
    subject: (v) => `${v.platform} හි ${v.organization} විවෘත කරන්න`,
    text: (v) =>
      `ආයුබෝවන් ${v.name},\n\n${v.organization} විවෘත කිරීමට ඔබගේ ඊමේල් ලිපිනය තහවුරු කර මුරපදයක් තෝරන්න:\n\n${v.url}\n\nමෙම සබැඳිය එක් වරක් පමණක්, පැය ${v.hours}ක් දක්වා ක්‍රියා කරයි. ඔබ මෙය ඉල්ලුවේ නැත්නම්, මෙම ඊමේල් පණිවිඩය නොසලකා හරින්න.`,
  },
  ta: {
    subject: (v) => `${v.platform} இல் ${v.organization} ஐத் திறக்கவும்`,
    text: (v) =>
      `வணக்கம் ${v.name},\n\n${v.organization} ஐத் திறக்க உங்கள் மின்னஞ்சல் முகவரியை உறுதிசெய்து, கடவுச்சொல்லைத் தேர்ந்தெடுக்கவும்:\n\n${v.url}\n\nஇந்த இணைப்பு ஒரு முறை மட்டும், ${v.hours} மணிநேரம் வரை செயல்படும். நீங்கள் இதைக் கேட்கவில்லை என்றால், இந்த மின்னஞ்சலைப் புறக்கணிக்கலாம்.`,
  },
  ar: {
    subject: (v) => `افتح ${v.organization} على ${v.platform}`,
    text: (v) =>
      `مرحبًا ${v.name}،\n\nأكّد بريدك الإلكتروني واختر كلمة مرور لفتح ${v.organization}:\n\n${v.url}\n\nيعمل هذا الرابط مرة واحدة، لمدة ${v.hours} ساعة. إذا لم تطلب ذلك، فتجاهل هذه الرسالة.`,
  },
};

export function signupMessage(locale: Locale, values: Values) {
  const { subject, text } = TEXTS[locale];
  return { subject: subject(values), text: text(values) };
}
