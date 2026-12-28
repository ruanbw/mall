import type { Extensions, JSONContent } from '@tiptap/core';
import type { Editor } from '@tiptap/vue-3';

import type { Component } from 'vue';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    imageUpload: {
      uploadImage: () => ReturnType;
    };
  }
}

export interface ImageUploadOptions {
  /** 允许的文件类型，默认 'image/*' */
  accept?: string;
  /**
   * 是否允许通过「图片链接」插入外链图片，默认 true。
   * 设为 false 时工具栏只提供上传入口，适合图片必须入库的业务场景。
   */
  allowRemoteUrl?: boolean;
  /** 最大文件大小(字节)，默认 5MB */
  maxSize?: number;
  /** 上传失败回调，未提供时使用 alert 弹窗提示 */
  onUploadError?: (error: unknown) => void;
  /** 上传函数，返回图片 URL，可选 onProgress 回调报告上传进度 */
  upload: (
    file: File,
    onProgress?: (percent: number) => void,
  ) => Promise<ImageUploadResult | string>;
}

export interface ImageUploadResult {
  /** 业务侧对象存储 key；返回值会写入图片节点的 data-key 属性 */
  key?: string;
  /** 图片可访问地址，写入图片节点的 src 属性 */
  url: string;
}

export interface TipTapProps {
  /** 文本颜色预设，默认使用后台主题色 */
  colors?: string[];
  editable?: boolean;
  extensions?: Extensions;
  /** 高亮颜色预设，默认使用后台主题色 */
  highlightColors?: string[];
  imageUpload?: ImageUploadOptions;
  minHeight?: number | string;
  maxHeight?: number | string;
  placeholder?: string;
  previewable?: boolean;
  toolbar?: boolean;
}

export interface TipTapPreviewProps {
  class?: any;
  content?: string;
  minHeight?: number | string;
}

export interface VbenTiptapChangeEvent {
  html: string;
  json: JSONContent;
  text: string;
}

export interface VbenTiptapExtensionOptions {
  imageUpload?: ImageUploadOptions;
  /** 内部使用：追踪 blob URL 以便组件销毁时清理 */
  _blobUrlTracker?: Set<string>;
  placeholder?: string;
}

export interface ToolbarAction {
  action: (editor: Editor) => void;
  active?: {
    attrs?: Record<string, unknown>;
    name: string;
  };
  can?: (editor: Editor) => boolean;
  icon?: Component;
  indicatorColor?: (editor: Editor) => string | undefined;
  isActive?: (editor: Editor) => boolean;
  label: string;
  menu?: {
    items: ToolbarMenuItem[];
  };
  palette?: {
    apply: (editor: Editor, color: string) => void;
    clear?: (editor: Editor) => void;
    colors: string[];
    currentColor?: (editor: Editor) => string | undefined;
  };
  triggerText?: ((editor?: Editor) => string) | string;
}

export interface ToolbarMenuItem {
  action: (editor: Editor) => void;
  can?: (editor: Editor) => boolean;
  isActive?: (editor: Editor) => boolean;
  label: string;
  shortLabel: string;
}
