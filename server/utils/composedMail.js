// Validates a mail composed on the site; returns { error } or the cleaned mail
export function readComposedMail({ subject, body, cc, bcc }) {
  const mail = {
    subject: String(subject || '').replace(/\s+/g, ' ').trim(),
    text: String(body || '').trim(),
  };
  if (!mail.subject || !mail.text) return { error: 'Please enter a subject and a message.' };
  if (mail.subject.length > 300 || mail.text.length > 20000) return { error: 'This message is too long. Please shorten it.' };
  for (const [key, value] of Object.entries({ cc, bcc })) {
    mail[key] = String(value || '').split(/[,;]/).map(a => a.trim()).filter(Boolean);
    if (mail[key].length > 10) return { error: `Please enter at most 10 ${key.toUpperCase()} addresses.` };
    const invalid = mail[key].find(a => !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(a));
    if (invalid) return { error: `"${invalid}" is not a valid ${key.toUpperCase()} email address.` };
  }
  return mail;
}
