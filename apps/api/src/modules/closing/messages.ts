import type { Locale } from '@coderog/contracts';

interface Values {
  name: string;
  organization: string;
  date: string;
  url: string;
}

const TEXTS: Record<Locale, { subject: (v: Values) => string; text: (v: Values) => string }> = {
  en: {
    subject: (v) => `${v.organization} will be deleted on ${v.date}`,
    text: (v) =>
      `Hello ${v.name},\n\nSomebody asked to delete ${v.organization}. On ${v.date}, all people, courses, results, payments and files are deleted for good.\n\nUntil then everything works as before. An owner can download all data or cancel the deletion here:\n\n${v.url}\n\nIf you don't know about this, cancel it and change your password.`,
  },
  si: {
    subject: (v) => `${v.organization} ${v.date} දින මකා දැමේ`,
    text: (v) =>
      `ආයුබෝවන් ${v.name},\n\n${v.organization} මකා දමන ලෙස කෙනෙක් ඉල්ලා ඇත. ${v.date} දින සියලු පුද්ගලයින්, පාඨමාලා, ප්‍රතිඵල, ගෙවීම් සහ ගොනු ස්ථිරවම මකා දැමේ.\n\nඑතෙක් සියල්ල පෙර පරිදිම ක්‍රියා කරයි. හිමිකරුවෙකුට සියලු දත්ත බාගැනීමට හෝ මකා දැමීම අවලංගු කිරීමට මෙතැනින් හැකිය:\n\n${v.url}\n\nඔබ මේ ගැන නොදන්නේ නම්, එය අවලංගු කර ඔබගේ මුරපදය වෙනස් කරන්න.`,
  },
  ta: {
    subject: (v) => `${v.organization} ${v.date} அன்று நீக்கப்படும்`,
    text: (v) =>
      `வணக்கம் ${v.name},\n\n${v.organization} ஐ நீக்குமாறு ஒருவர் கேட்டுள்ளார். ${v.date} அன்று அனைத்து நபர்கள், பாடநெறிகள், முடிவுகள், கட்டணங்கள் மற்றும் கோப்புகள் நிரந்தரமாக நீக்கப்படும்.\n\nஅதுவரை அனைத்தும் முன்பு போலவே செயல்படும். உரிமையாளர் அனைத்து தரவையும் பதிவிறக்கலாம் அல்லது நீக்கத்தை இங்கே ரத்து செய்யலாம்:\n\n${v.url}\n\nஇது உங்களுக்குத் தெரியாவிட்டால், அதை ரத்து செய்து உங்கள் கடவுச்சொல்லை மாற்றவும்.`,
  },
  ar: {
    subject: (v) => `سيتم حذف ${v.organization} في ${v.date}`,
    text: (v) =>
      `مرحبًا ${v.name}،\n\nطلب أحدهم حذف ${v.organization}. في ${v.date} يُحذف نهائيًا جميع الأشخاص والدورات والنتائج والمدفوعات والملفات.\n\nحتى ذلك الحين يعمل كل شيء كما كان. يستطيع المالك تنزيل جميع البيانات أو إلغاء الحذف هنا:\n\n${v.url}\n\nإذا لم تكن تعلم بذلك، فألغِ الحذف وغيّر كلمة مرورك.`,
  },
};

export function deletionMessage(
  locale: Locale,
  { at, timeZone, ...values }: Omit<Values, 'date'> & { at: Date; timeZone: string },
) {
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone }).format(at);
  const { subject, text } = TEXTS[locale];
  return { subject: subject({ ...values, date }), text: text({ ...values, date }) };
}
