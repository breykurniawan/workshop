"""Read one bounded IMAP batch. Only normalized message data goes to stdout."""
import email.policy
from email.parser import BytesParser
import imaplib
import json
import os
import re
import ssl
import sys
from datetime import datetime, timezone

LIMIT = 2_000_000


def decode(raw, uid, sent, truncated=False):
    msg = BytesParser(policy=email.policy.default).parsebytes(raw)
    def header(name):
        return str(msg.get(name, '')).strip()

    def ids(name):
        return re.findall(r'<[^<>\s]{1,500}>', header(name))[-60:]

    field = msg.get('To' if sent else 'From')
    addresses = getattr(field, 'addresses', [])
    address = addresses[0].addr_spec.lower() if len(addresses) == 1 else ''
    kind = 'sent' if sent else 'reply'
    if not sent:
        if (msg.get_content_type() == 'multipart/report' or
                address.split('@')[0] in ('mailer-daemon', 'postmaster') or
                header('Return-Path') == '<>' or
                re.match(r'(?i)^(undeliverable|delivery status notification|mail delivery failed)', header('Subject'))):
            kind = 'bounce'
        elif (header('Auto-Submitted').lower() not in ('', 'no') or
              header('Precedence').lower() in ('bulk', 'list', 'junk') or
              msg.get('X-Autoreply') is not None or msg.get('List-Id') is not None or
              re.match(r'(?i)^(automatic reply|out of office|balasan otomatis)', header('Subject'))):
            kind = 'auto'
    body = msg.get_body(preferencelist=('plain',))
    text = ''
    if body and body.get_content_type() == 'text/plain' and not truncated:
        try:
            text = body.get_content()
        except (LookupError, UnicodeError):
            text = (body.get_payload(decode=True) or b'').decode('utf8', 'replace')
    try:
        date = msg['Date'].datetime.astimezone(timezone.utc).isoformat()
    except (AttributeError, ValueError, OverflowError):
        date = None
    return dict(uid=uid, address=address, kind=kind, date=date,
                messageId=next(iter(ids('Message-ID')), None),
                parent=next(iter(ids('In-Reply-To')), None), refs=ids('References'),
                subject=header('Subject')[:500], text=text[:50000],
                partial=truncated or not text or len(text) > 50000)


def read_batch(client, folder, previous, last, sent):
    if not re.fullmatch(r'[ -~]{1,128}', folder) or '"' in folder or '\\' in folder:
        raise ValueError('folder')
    if client.select('"'+folder+'"', readonly=True)[0] != 'OK':
        raise ValueError('select')
    validity = int(client.response('UIDVALIDITY')[1][0])
    start = last+1 if validity == previous else 1
    status, data = client.uid('SEARCH', None, 'UID', f'{start}:*')
    if status != 'OK':
        raise ValueError('search')
    # IMAP ranges can be reversed when start is greater than the last UID.
    uids = sorted(n for n in map(int, data[0].split()) if n >= start)
    messages = []
    for uid in uids[:20]:
        status, data = client.uid('FETCH', str(uid), f'(BODY.PEEK[]<0.{LIMIT+1}>)')
        if status != 'OK':
            raise ValueError('fetch')
        raw = next(item[1] for item in data if isinstance(item, tuple))
        messages.append(decode(raw, uid, sent, len(raw) > LIMIT))
    return dict(validity=validity, messages=messages, more=len(uids)>20)


def main():
    env = os.environ
    with imaplib.IMAP4_SSL(env['IMAP_HOST'], int(env.get('IMAP_PORT', '993')),
                           ssl_context=ssl.create_default_context(), timeout=15) as client:
        client.login(env['IMAP_USER'], env['IMAP_PASS'])
        batch = read_batch(client, sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]=='sent')
    for message in batch['messages']:
        for key, value in message.items():
            if isinstance(value, str):
                message[key] = value.replace('\x00', '')
        message['refs'] = [item.replace('\x00', '') for item in message['refs']]
    print(json.dumps(batch, ensure_ascii=True))


if __name__ == '__main__':
    try:
        main()
    except Exception:
        sys.exit('IMAP read failed')
