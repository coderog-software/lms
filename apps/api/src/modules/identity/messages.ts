import { DEFAULT_LOCALE, isLocale, type Locale } from '@coderog/contracts';

interface Values {
  name: string;
  organization: string;
  url: string;
  hours: number;
}
interface Text {
  subject: (v: Values) => string;
  text: (v: Values) => string;
}

const TEXTS: Record<Locale, Record<'invitation' | 'reset', Text>> = {
  en: {
    invitation: {
      subject: (v) => `Your account at ${v.organization}`,
      text: (v) =>
        `Hello ${v.name},\n\n${v.organization} has created an account for you. Choose your password here:\n\n${v.url}\n\nThis link works once, for ${v.hours} hours.`,
    },
    reset: {
      subject: () => 'Reset your password',
      text: (v) =>
        `Hello ${v.name},\n\nChoose a new password for ${v.organization} here:\n\n${v.url}\n\nThis link works once, for ${v.hours} hour. If you did not ask for it, you can ignore this email.`,
    },
  },
  si: {
    invitation: {
      subject: (v) => `${v.organization} හි ඔබගේ ගිණුම`,
      text: (v) =>
        `ආයුබෝවන් ${v.name},\n\n${v.organization} ඔබ වෙනුවෙන් ගිණුමක් සාදා ඇත. ඔබගේ මුරපදය මෙතැනින් තෝරන්න:\n\n${v.url}\n\nමෙම සබැඳිය එක් වරක් පමණක්, පැය ${v.hours}ක් දක්වා ක්‍රියා කරයි.`,
    },
    reset: {
      subject: () => 'ඔබගේ මුරපදය යළි සකසන්න',
      text: (v) =>
        `ආයුබෝවන් ${v.name},\n\n${v.organization} සඳහා නව මුරපදයක් මෙතැනින් තෝරන්න:\n\n${v.url}\n\nමෙම සබැඳිය එක් වරක් පමණක්, පැය ${v.hours}ක් දක්වා ක්‍රියා කරයි. ඔබ මෙය ඉල්ලුවේ නැත්නම්, මෙම ඊමේල් පණිවිඩය නොසලකා හරින්න.`,
    },
  },
  ta: {
    invitation: {
      subject: (v) => `${v.organization} இல் உங்கள் கணக்கு`,
      text: (v) =>
        `வணக்கம் ${v.name},\n\n${v.organization} உங்களுக்காக ஒரு கணக்கை உருவாக்கியுள்ளது. உங்கள் கடவுச்சொல்லை இங்கே தேர்ந்தெடுக்கவும்:\n\n${v.url}\n\nஇந்த இணைப்பு ஒரு முறை மட்டும், ${v.hours} மணிநேரம் வரை செயல்படும்.`,
    },
    reset: {
      subject: () => 'உங்கள் கடவுச்சொல்லை மீட்டமைக்கவும்',
      text: (v) =>
        `வணக்கம் ${v.name},\n\n${v.organization} க்கான புதிய கடவுச்சொல்லை இங்கே தேர்ந்தெடுக்கவும்:\n\n${v.url}\n\nஇந்த இணைப்பு ஒரு முறை மட்டும், ${v.hours} மணிநேரம் வரை செயல்படும். நீங்கள் இதைக் கேட்கவில்லை என்றால், இந்த மின்னஞ்சலைப் புறக்கணிக்கலாம்.`,
    },
  },
  ar: {
    invitation: {
      subject: (v) => `حسابك في ${v.organization}`,
      text: (v) =>
        `مرحبًا ${v.name}،\n\nأنشأت ${v.organization} حسابًا لك. اختر كلمة المرور من هنا:\n\n${v.url}\n\nيعمل هذا الرابط مرة واحدة، لمدة ${v.hours} ساعة.`,
    },
    reset: {
      subject: () => 'إعادة تعيين كلمة المرور',
      text: (v) =>
        `مرحبًا ${v.name}،\n\nاختر كلمة مرور جديدة لـ ${v.organization} من هنا:\n\n${v.url}\n\nيعمل هذا الرابط مرة واحدة، لمدة ${v.hours} ساعة. إذا لم تطلب ذلك، فتجاهل هذه الرسالة.`,
    },
  },
};

export function accessLinkMessage(locale: string, reason: 'invitation' | 'reset', values: Values) {
  const { subject, text } = TEXTS[isLocale(locale) ? locale : DEFAULT_LOCALE][reason];
  return { subject: subject(values), text: text(values) };
}
