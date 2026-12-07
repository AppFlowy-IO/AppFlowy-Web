import { bookmarkUrl } from '../bookmark-actions';

test.each(['https://example.com', 'http://example.com/path?q=1#section', 'www.example.com', 'example.com'])(
  'accepts web link %s',
  (url) => {
    expect(bookmarkUrl(url)).toMatch(/^https?:\/\//);
  }
);
test.each([
  '',
  '(https://example.com',
  'not a link',
  'javascript:alert(1)',
  'data:text/html,test',
  'https://user:password@example.com',
])('rejects invalid or unsafe draft %s', (url) => {
  expect(bookmarkUrl(url)).toBeUndefined();
});
// Flutter can open native files. A browser cannot grant access to those paths.
test.each([
  'report.pdf',
  'report.docx',
  'photo.png',
  'notes.txt',
  'noextension',
  'a file.pdf',
  'file.name.pdf',
  'REPORT.PDF',
  'deep/path/file.pdf',
  'special%20file.txt',
  '',
  'sheet.xlsx',
  'slides.pptx',
  'archive.zip',
  'music.mp3',
  'video.mp4',
])('native file URL %s remains an unsupported draft', (file) => {
  expect(bookmarkUrl(`file:///Users/example/${file}`)).toBeUndefined();
});

// Flutter DefaultParser smoke corpus, adapted to explicit browser URL expectations.
test.each([
  'https://www.baidu.com/',
  'https://appflowy.io/',
  'https://github.com/AppFlowy-IO/AppFlowy',
  'https://github.com/',
  'https://www.figma.com/design/3K0ai4FhDOJ3Lts8G3KOVP/Page?node-id=7282-4007&p=f&t=rpfvEvh9K9J9WkIo-0',
  'https://www.figma.com/files/drafts',
  'https://www.youtube.com/watch?v=LyY5Rh9qBvA',
  'https://www.youtube.com/',
  'https://www.youtube.com/watch?v=a6GDT7',
  'http://www.test.com/',
  'https://www.baidu.com/s?wd=test&rsv_spt=1&rsv_iqid=0xb6a7840b00e5324a&issp=1&f=8&rsv_bp=1&rsv_idx=2&ie=utf-8&tn=22073068_7_oem_dg&rsv_dl=tb&rsv_enter=1&rsv_sug3=5&rsv_sug1=4&rsv_sug7=100&rsv_sug2=0&rsv_btype=i&prefixsug=test&rsp=9&inputT=478&rsv_sug4=547',
  'https://www.google.com/',
  'https://www.google.com.hk/search?q=test&oq=test&gs_lcrp=EgZjaHJvbWUyCQgAEEUYORiABDIHCAEQABiABDIHCAIQABiABDIHCAMQABiABDIHCAQQABiABDIHCAUQABiABDIHCAYQABiABDIHCAcQABiABDIHCAgQLhiABDIHCAkQABiABNIBCTE4MDJqMGoxNagCCLACAfEFAQs7K9PprSfxBQELOyvT6a0n&sourceid=chrome&ie=UTF-8',
  'www.baidu.com',
  'baidu.com',
  'com',
  'https://www.baidu.com',
  'https://github.com/AppFlowy-IO/AppFlowy',
  'https://appflowy.com/app/c29fafc4-b7c0-4549-8702-71339b0fd9ea/59f36be8-9b2f-4d3e-b6a1-816c6c2043e5?blockId=GCY_T4',
])('Flutter URL corpus: %s', (value) => {
  if (value === 'com') expect(bookmarkUrl(value)).toBeUndefined();
  else expect(bookmarkUrl(value)).toMatch(/^https?:\/\//);
});
