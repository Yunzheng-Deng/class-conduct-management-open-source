
const encoder = new TextEncoder();

function encodedWord(value) {
  return '=?UTF-8?B?' + Buffer.from(value, 'utf8').toString('base64') + '?=';
}

export async function sendQqFeedback({mailbox, authorization, subject, message}) {
  if (!/^[A-Za-z0-9_.-]+@qq\.com$/i.test(mailbox) || !/^[a-zA-Z0-9]{16}$/.test(authorization.replace(/\s/g,''))) {
    throw new Error('QQ mail configuration is invalid');
  }
  const {connect} = await import('cloudflare:sockets');
  const socket = connect({hostname:'smtp.qq.com',port:465},{secureTransport:'on'});
  const reader = socket.readable.getReader();
  const writer = socket.writable.getWriter();
  const decoder = new TextDecoder();
  let pending = '';
  let accepted = false;
  let timeout;
  const timeoutPromise = new Promise((_, reject) => {
    timeout = setTimeout(() => {
      socket.close().catch(() => {});
      reject(new Error('SMTP connection timed out'));
    }, 8000);
  });

  async function expect(expected) {
    let continued = false;
    do {
      let end = pending.indexOf('\r\n');
      while (end < 0) {
        const {value,done} = await reader.read();
        if (done) throw new Error('SMTP connection closed');
        pending += decoder.decode(value, {stream: true});
        if (pending.length > 16384) throw new Error('SMTP response too long');
        end = pending.indexOf('\r\n');
      }
      const line = pending.slice(0,end);
      pending = pending.slice(end+2);
      if (!/^\d{3}[ -]/.test(line) || !expected.includes(Number(line.slice(0,3)))) {
        throw new Error('SMTP command was rejected');
      }
      continued = line[3] === '-';
    } while (continued);
  }
  async function command(value, ...expected) {
    await writer.write(encoder.encode(value+'\r\n'));
    await expect(expected);
  }
  const base64 = value => Buffer.from(value,'utf8').toString('base64');
  async function runSession() {
    await expect([220]);
    await command('EHLO localhost',250);
    await command('AUTH LOGIN',334);
    await command(base64(mailbox),334);
    await command(base64(authorization.replace(/\s/g,'')),235);
    await command('MAIL FROM:<'+mailbox+'>',250);
    await command('RCPT TO:<'+mailbox+'>',250,251);
    await command('DATA',354);
    const body = (base64(message).match(/.{1,76}/g) || ['']).join('\r\n');
    const headers = [
      'From: <'+mailbox+'>', 'To: <'+mailbox+'>', 'Subject: '+encodedWord(subject),
      'Date: '+new Date().toUTCString(), 'Message-ID: <'+crypto.randomUUID()+'@qq.com>',
      'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
    ];
    await command(headers.join('\r\n')+'\r\n\r\n'+body+'\r\n.',250);
    accepted = true;
    await command('QUIT',221).catch(() => {});
  }
  try {
    await Promise.race([runSession(), timeoutPromise]);
  } catch (error) {
    if (!accepted) throw error;
  } finally {
    clearTimeout(timeout);
    socket.close().catch(() => {});
  }
}

