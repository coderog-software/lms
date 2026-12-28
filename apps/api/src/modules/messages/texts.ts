import type { Locale, MessageKind, MessageTemplateInput } from '@coderog/contracts';

type Words = readonly [subject: string, body: string, sms: string];

/** What an email says around the message itself. */
const FRAME: Record<Locale, { hello: string; why: string; open: string }> = {
  en: {
    hello: 'Hello {name},',
    why: 'You can choose which messages you receive in your account.',
    open: 'Open',
  },
  si: {
    hello: 'ආයුබෝවන් {name},',
    why: 'ඔබට ලැබෙන පණිවිඩ මොනවාදැයි ඔබගේ ගිණුමෙන් තෝරා ගත හැක.',
    open: 'විවෘත කරන්න',
  },
  ta: {
    hello: 'வணக்கம் {name},',
    why: 'எந்தச் செய்திகளைப் பெற வேண்டும் என்பதை உங்கள் கணக்கில் தேர்ந்தெடுக்கலாம்.',
    open: 'திற',
  },
  ar: {
    hello: 'مرحبًا {name}،',
    why: 'يمكنك اختيار الرسائل التي تصلك من حسابك.',
    open: 'فتح',
  },
};

const WORDS: Record<Locale, Record<MessageKind, Words>> = {
  en: {
    announcement: ['{title}', '{text}', '{organization}: {title}. {link}'],
    absence: [
      '{student} was absent',
      '{student} was marked absent in {class} on {date}. If this is a mistake, please contact {organization}.',
      '{organization}: {student} was absent in {class} on {date}.',
    ],
    result: [
      'A result for {student}: {title}',
      'The result of {student} for {title} in {course} is ready.',
      '{organization}: the result of {student} for {title} is ready. {link}',
    ],
    invoice: [
      'Invoice {number} for {student}',
      'There is a new invoice for {student}.\n\nInvoice {number}: {amount}\nPlease pay by {date}.',
      '{organization}: invoice {number} for {student}, {amount}, to pay by {date}. {link}',
    ],
    reminder: [
      'Reminder: invoice {number} for {student}',
      'Invoice {number} for {student} is not paid yet.\n\nStill to pay: {amount}\nLast day to pay: {date}\n\nIf you have already paid, you can ignore this message.',
      '{organization}: {amount} of invoice {number} for {student} is not paid yet. Last day to pay: {date}. {link}',
    ],
    payment: [
      'We received your payment',
      'Thank you. {organization} has received {amount} for {student}. The number of the receipt is {number}.',
      '{organization}: we received {amount} for {student}. Receipt {number}.',
    ],
    report_card: [
      'Report card of {student}: {term}',
      'The report card of {student} for {term} is ready.',
      '{organization}: the report card of {student} for {term} is ready. {link}',
    ],
    certificate: [
      'A certificate for {student}',
      '{student} has received a certificate for {course}. Congratulations!',
      '{organization}: {student} has received a certificate for {course}. {link}',
    ],
    test: [
      'A test message',
      'This is a test message from {organization}. Sending works.',
      '{organization}: this is a test message. Sending works.',
    ],
  },
  si: {
    announcement: ['{title}', '{text}', '{organization}: {title}. {link}'],
    absence: [
      '{student} පැමිණ නොසිටියේය',
      '{date} දින {class} පන්තියට {student} පැමිණ නොසිටි බව සටහන් වී ඇත. මෙය වැරදීමක් නම්, කරුණාකර {organization} අමතන්න.',
      '{organization}: {date} දින {class} පන්තියට {student} පැමිණ නොසිටියේය.',
    ],
    result: [
      '{student} සඳහා ප්‍රතිඵලයක්: {title}',
      '{course} හි {title} සඳහා {student} ගේ ප්‍රතිඵලය සූදානම්.',
      '{organization}: {title} සඳහා {student} ගේ ප්‍රතිඵලය සූදානම්. {link}',
    ],
    invoice: [
      '{student} සඳහා ඉන්වොයිසිය {number}',
      '{student} සඳහා නව ඉන්වොයිසියක් ඇත.\n\nඉන්වොයිසිය {number}: {amount}\nකරුණාකර {date} දිනට පෙර ගෙවන්න.',
      '{organization}: {student} සඳහා ඉන්වොයිසිය {number}, {amount}, ගෙවිය යුතු අවසාන දිනය {date}. {link}',
    ],
    reminder: [
      'සිහිකැඳවීම: {student} සඳහා ඉන්වොයිසිය {number}',
      '{student} සඳහා ඉන්වොයිසිය {number} තවම ගෙවා නැත.\n\nතව ගෙවිය යුතු මුදල: {amount}\nගෙවීමට අවසාන දිනය: {date}\n\nඔබ දැනටමත් ගෙවා ඇත්නම්, මෙම පණිවිඩය නොසලකා හරින්න.',
      '{organization}: {student} සඳහා ඉන්වොයිසිය {number} හි {amount} තවම ගෙවා නැත. අවසාන දිනය: {date}. {link}',
    ],
    payment: [
      'ඔබගේ ගෙවීම ලැබුණි',
      'ස්තූතියි. {student} සඳහා {amount} {organization} වෙත ලැබුණි. රිසිට්පත් අංකය {number}.',
      '{organization}: {student} සඳහා {amount} ලැබුණි. රිසිට්පත {number}.',
    ],
    report_card: [
      '{student} ගේ ප්‍රගති වාර්තාව: {term}',
      '{term} සඳහා {student} ගේ ප්‍රගති වාර්තාව සූදානම්.',
      '{organization}: {term} සඳහා {student} ගේ ප්‍රගති වාර්තාව සූදානම්. {link}',
    ],
    certificate: [
      '{student} සඳහා සහතිකයක්',
      '{course} සඳහා {student} වෙත සහතිකයක් ලැබී ඇත. සුබ පැතුම්!',
      '{organization}: {course} සඳහා {student} වෙත සහතිකයක් ලැබී ඇත. {link}',
    ],
    test: [
      'පරීක්ෂණ පණිවිඩයක්',
      'මෙය {organization} වෙතින් පරීක්ෂණ පණිවිඩයකි. යැවීම ක්‍රියා කරයි.',
      '{organization}: මෙය පරීක්ෂණ පණිවිඩයකි. යැවීම ක්‍රියා කරයි.',
    ],
  },
  ta: {
    announcement: ['{title}', '{text}', '{organization}: {title}. {link}'],
    absence: [
      '{student} வரவில்லை',
      '{date} அன்று {class} வகுப்பிற்கு {student} வரவில்லை எனப் பதிவு செய்யப்பட்டுள்ளது. இது தவறு என்றால், {organization} ஐத் தொடர்பு கொள்ளவும்.',
      '{organization}: {date} அன்று {class} வகுப்பிற்கு {student} வரவில்லை.',
    ],
    result: [
      '{student} க்கான முடிவு: {title}',
      '{course} இல் {title} க்கான {student} இன் முடிவு தயாராக உள்ளது.',
      '{organization}: {title} க்கான {student} இன் முடிவு தயாராக உள்ளது. {link}',
    ],
    invoice: [
      '{student} க்கான விலைப்பட்டியல் {number}',
      '{student} க்குப் புதிய விலைப்பட்டியல் உள்ளது.\n\nவிலைப்பட்டியல் {number}: {amount}\n{date} க்குள் செலுத்தவும்.',
      '{organization}: {student} க்கான விலைப்பட்டியல் {number}, {amount}, செலுத்த வேண்டிய கடைசி நாள் {date}. {link}',
    ],
    reminder: [
      'நினைவூட்டல்: {student} க்கான விலைப்பட்டியல் {number}',
      '{student} க்கான விலைப்பட்டியல் {number} இன்னும் செலுத்தப்படவில்லை.\n\nசெலுத்த வேண்டியது: {amount}\nகடைசி நாள்: {date}\n\nநீங்கள் ஏற்கனவே செலுத்தியிருந்தால், இந்தச் செய்தியைப் புறக்கணிக்கலாம்.',
      '{organization}: {student} க்கான விலைப்பட்டியல் {number} இல் {amount} இன்னும் செலுத்தப்படவில்லை. கடைசி நாள்: {date}. {link}',
    ],
    payment: [
      'உங்கள் கட்டணம் கிடைத்தது',
      'நன்றி. {student} க்காக {amount} {organization} க்குக் கிடைத்தது. ரசீது எண் {number}.',
      '{organization}: {student} க்காக {amount} கிடைத்தது. ரசீது {number}.',
    ],
    report_card: [
      '{student} இன் முன்னேற்ற அறிக்கை: {term}',
      '{term} க்கான {student} இன் முன்னேற்ற அறிக்கை தயாராக உள்ளது.',
      '{organization}: {term} க்கான {student} இன் முன்னேற்ற அறிக்கை தயாராக உள்ளது. {link}',
    ],
    certificate: [
      '{student} க்கு ஒரு சான்றிதழ்',
      '{course} க்கான சான்றிதழை {student} பெற்றுள்ளார். வாழ்த்துகள்!',
      '{organization}: {course} க்கான சான்றிதழை {student} பெற்றுள்ளார். {link}',
    ],
    test: [
      'சோதனைச் செய்தி',
      'இது {organization} இலிருந்து வந்த சோதனைச் செய்தி. அனுப்புதல் செயல்படுகிறது.',
      '{organization}: இது ஒரு சோதனைச் செய்தி. அனுப்புதல் செயல்படுகிறது.',
    ],
  },
  ar: {
    announcement: ['{title}', '{text}', '{organization}: {title}. {link}'],
    absence: [
      'غياب {student}',
      'سُجّل غياب {student} عن {class} بتاريخ {date}. إذا كان هذا خطأ، فيرجى التواصل مع {organization}.',
      '{organization}: تغيّب {student} عن {class} بتاريخ {date}.',
    ],
    result: [
      'نتيجة {student}: {title}',
      'نتيجة {student} في {title} ضمن {course} جاهزة.',
      '{organization}: نتيجة {student} في {title} جاهزة. {link}',
    ],
    invoice: [
      'الفاتورة {number} للطالب {student}',
      'توجد فاتورة جديدة للطالب {student}.\n\nالفاتورة {number}: {amount}\nيرجى الدفع قبل {date}.',
      '{organization}: الفاتورة {number} للطالب {student}، {amount}، آخر موعد للدفع {date}. {link}',
    ],
    reminder: [
      'تذكير: الفاتورة {number} للطالب {student}',
      'لم تُدفع الفاتورة {number} للطالب {student} بعد.\n\nالمبلغ المتبقي: {amount}\nآخر موعد للدفع: {date}\n\nإذا كنت قد دفعت بالفعل، فتجاهل هذه الرسالة.',
      '{organization}: لم يُدفع بعد {amount} من الفاتورة {number} للطالب {student}. آخر موعد: {date}. {link}',
    ],
    payment: [
      'استلمنا دفعتك',
      'شكرًا لك. استلمت {organization} مبلغ {amount} عن {student}. رقم الإيصال {number}.',
      '{organization}: استلمنا {amount} عن {student}. الإيصال {number}.',
    ],
    report_card: [
      'كشف درجات {student}: {term}',
      'كشف درجات {student} عن {term} جاهز.',
      '{organization}: كشف درجات {student} عن {term} جاهز. {link}',
    ],
    certificate: [
      'شهادة للطالب {student}',
      'حصل {student} على شهادة في {course}. تهانينا!',
      '{organization}: حصل {student} على شهادة في {course}. {link}',
    ],
    test: [
      'رسالة تجريبية',
      'هذه رسالة تجريبية من {organization}. الإرسال يعمل.',
      '{organization}: هذه رسالة تجريبية. الإرسال يعمل.',
    ],
  },
};

/** The words that come with the system. */
export function defaultTemplate(kind: MessageKind, locale: Locale): MessageTemplateInput {
  const [emailSubject, body, smsText] = WORDS[locale][kind];
  return { emailSubject, emailText: `${FRAME[locale].hello}\n\n${body}\n\n{link}`, smsText };
}

export const frame = (locale: Locale) => FRAME[locale];
