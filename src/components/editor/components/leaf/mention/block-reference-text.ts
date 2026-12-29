import { Element, Node, Text } from 'slate';

import { CustomEditor } from '@/application/slate-yjs/command';
import {
  AudioBlockData,
  BlockType,
  FileBlockData,
  GoogleDriveBlockData,
  ImageBlockData,
  PDFBlockData,
  VideoBlockData,
  YjsEditorKey,
} from '@/application/types';
import { audioName } from '@/components/editor/components/blocks/audio/audio-data';
import { driveName } from '@/components/editor/components/blocks/google-drive/drive-data';
import { imageName } from '@/components/editor/components/blocks/image/image-data';
import { pdfFileName } from '@/components/editor/components/blocks/pdf/pdf-data';
import { videoName } from '@/components/editor/components/blocks/video/video-data';
import { buildFallbackLinkPreviewData } from '@/utils/link-preview';

export function blockReferenceText(node: Element | Text): string {
  if (Element.isElement(node) && node.type === BlockType.ImageBlock) {
    return imageName(node.data as ImageBlockData);
  }

  if (Element.isElement(node) && node.type === BlockType.PDFBlock) {
    return pdfFileName(node.data as PDFBlockData);
  }

  if (Element.isElement(node) && node.type === BlockType.GoogleDriveBlock)
    return driveName(node.data as GoogleDriveBlockData);

  if (Element.isElement(node)) {
    if (node.type === BlockType.SimpleTableBlock) {
      // Flutter uses the first populated cell, rather than the structural table sentinel.
      for (const [child] of Node.descendants(node)) {
        if (Element.isElement(child) && child.type === YjsEditorKey.text) {
          const content = CustomEditor.getBlockTextContent(child).trim();

          if (content) return content;
        }
      }

      return '';
    }

    if (node.type === BlockType.AudioBlock) return audioName(node.data as AudioBlockData);
    if (node.type === BlockType.VideoBlock) return videoName(node.data as VideoBlockData);
    if (node.type === BlockType.LinkPreview) {
      const data = node.data as { url?: string; link_name?: string };

      return data.link_name || (data.url ? buildFallbackLinkPreviewData(data.url).title : '');
    }

    if (node.type === BlockType.FileBlock) {
      const data = node.data as FileBlockData;

      if (data.name?.trim()) return data.name;
      try {
        return decodeURIComponent(new URL(data.url || '').pathname.split('/').pop() || '');
      } catch {
        return '';
      }
    }

    const meetingTitle = (node.data as { title?: unknown })?.title;

    if (node.type === BlockType.AIMeetingBlock && typeof meetingTitle === 'string') return meetingTitle;
  }

  return CustomEditor.getBlockTextContent(node, 2).replace(/\n/g, ' ');
}
