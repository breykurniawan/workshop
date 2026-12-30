import unittest
from imap_reader import decode, read_batch


class FakeMailbox:
    def select(self, folder, readonly):
        assert folder == '"INBOX"' and readonly
        return 'OK', []

    def response(self, key):
        assert key == 'UIDVALIDITY'
        return key, [b'37']

    def uid(self, action, *args):
        if action == 'SEARCH':
            return 'OK', [b'4 5']
        assert action == 'FETCH' and 'BODY.PEEK[]' in args[1]
        return 'OK', [(b'header', b'From: A <A@example.invalid>\r\nSubject: Uji\r\n\r\nHalo')]


class MailTests(unittest.TestCase):
    def test_cursor(self):
        client = FakeMailbox()
        self.assertEqual(read_batch(client,'INBOX',37,5,False)['messages'],[])
        self.assertEqual(len(read_batch(client,'INBOX',36,5,False)['messages']),2)
        result = read_batch(client,'INBOX',37,4,False)['messages']
        self.assertEqual([m['uid'] for m in result],[5])
        self.assertEqual(result[0]['address'],'a@example.invalid')

    def test_headers(self):
        message = decode(b'From: Test <A@example.invalid>\r\nMessage-ID: <id@test>\r\n'
                         b'References: <one@test> <two@test>\r\nIn-Reply-To: <two@test>\r\n'
                         b'Subject: =?UTF-8?Q?Uji_baru?=\r\n\r\nOK',1,False)
        self.assertEqual(message['refs'],['<one@test>','<two@test>'])
        self.assertEqual(message['parent'],'<two@test>')
        self.assertEqual(message['messageId'],'<id@test>')
        self.assertEqual(message['subject'],'Uji baru')
        self.assertEqual(message['text'],'OK')

    def test_classification(self):
        for header,kind in [(b'Auto-Submitted: auto-replied','auto'),(b'Return-Path: <>','bounce'),
                            (b'From: MAILER-DAEMON@example.invalid','bounce'),(b'Auto-Submitted: no','reply')]:
            self.assertEqual(decode(header+b'\r\n\r\nHello',1,False)['kind'],kind)

    def test_html_not_rendered(self):
        msg=decode(b'To: a@example.invalid\r\nContent-Type: text/html\r\n\r\n<script>x</script>',1,True)
        self.assertEqual(msg['text'],'')
        self.assertEqual(msg['kind'],'sent')
        self.assertTrue(msg['partial'])


if __name__ == '__main__':
    unittest.main()
