<script lang="ts" setup>
import type { UploadProps } from 'ant-design-vue';

import type { UploadScene } from '#/api/storage';

import { computed, ref, watch } from 'vue';

import { LoaderCircle, Plus } from '@vben/icons';

import { Button, message, Upload } from 'ant-design-vue';

import {
  IMAGE_ACCEPT,
  UPLOAD_SCENE_MAX_SIZE,
  uploadImageApi,
} from '#/api/storage';

interface Props {
  /** 允许上传的文件类型 */
  accept?: string;
  /** 是否禁用 */
  disabled?: boolean;
  /** 最大文件体积（字节），默认取上传场景限制 */
  maxSize?: number;
  /** 对象存储 key */
  modelValue?: string;
  /** 已有图片的展示地址 */
  previewUrl?: string;
  /** 上传场景 */
  scene: UploadScene;
  /** 预览框边长（px） */
  size?: number;
  /** 底部提示文字 */
  tip?: string;
}

defineOptions({
  name: 'ObjectUpload',
});

const props = withDefaults(defineProps<Props>(), {
  accept: IMAGE_ACCEPT,
  disabled: false,
  maxSize: undefined,
  modelValue: '',
  previewUrl: '',
  size: 96,
  tip: '',
});

const emit = defineEmits<{
  change: [payload: { key: string; url: string }];
  'update:modelValue': [value: string];
  'update:previewUrl': [url: string];
}>();

const localUrl = ref('');
const uploading = ref(false);

const effectiveMaxSize = computed(
  () => props.maxSize ?? UPLOAD_SCENE_MAX_SIZE[props.scene],
);

const displayUrl = computed(() => {
  if (localUrl.value) {
    return localUrl.value;
  }
  if (props.previewUrl) {
    return props.previewUrl;
  }
  const value = props.modelValue;
  if (value.startsWith('http') || value.startsWith('/')) {
    return value;
  }
  return '';
});

const hasValue = computed(() =>
  Boolean(props.modelValue || props.previewUrl || localUrl.value),
);

const boxStyle = computed(() => ({
  height: `${props.size}px`,
  width: `${props.size}px`,
}));

watch(
  () => props.previewUrl,
  (value) => {
    localUrl.value = value || '';
  },
  { immediate: true },
);

async function handleFile(file: File) {
  if (props.disabled || uploading.value) {
    return;
  }
  const maxSize = effectiveMaxSize.value;
  if (file.size > maxSize) {
    message.error(`图片大小不能超过 ${maxSize / 1024 / 1024}MB`);
    return;
  }

  uploading.value = true;
  try {
    const result = await uploadImageApi(file, props.scene);
    localUrl.value = result.url;
    emit('update:modelValue', result.key);
    emit('update:previewUrl', result.url);
    emit('change', { key: result.key, url: result.url });
  } catch (error) {
    message.error(error instanceof Error ? error.message : '上传失败');
  } finally {
    uploading.value = false;
  }
}

const beforeUpload: NonNullable<UploadProps['beforeUpload']> = async (file) => {
  await handleFile(file);
  return false;
};

function handleClear() {
  localUrl.value = '';
  emit('update:modelValue', '');
  emit('update:previewUrl', '');
}
</script>

<template>
  <div class="inline-flex flex-col gap-1">
    <div class="flex items-end gap-1">
      <Upload
        :accept="accept"
        :before-upload="beforeUpload"
        :disabled="disabled || uploading"
        :show-upload-list="false"
      >
        <div
          class="relative flex items-center justify-center overflow-hidden rounded border border-dashed border-border bg-muted/40 transition-colors"
          :class="
            disabled
              ? 'cursor-not-allowed opacity-60'
              : 'cursor-pointer hover:border-primary'
          "
          :style="boxStyle"
          :title="displayUrl ? undefined : '上传图片'"
        >
          <img
            v-if="displayUrl"
            :src="displayUrl"
            alt=""
            class="h-full w-full object-cover"
          />
          <div
            v-else
            class="flex flex-col items-center gap-1 text-xs text-muted-foreground"
          >
            <Plus class="size-5" />
            <span v-if="size >= 72">上传图片</span>
          </div>
          <div
            v-if="uploading"
            class="absolute inset-0 flex items-center justify-center bg-background/60"
          >
            <LoaderCircle class="object-upload__spin size-5 text-primary" />
          </div>
        </div>
      </Upload>
      <Button
        v-if="hasValue && !disabled"
        danger
        size="small"
        type="link"
        @click="handleClear"
      >
        清除
      </Button>
    </div>
    <div v-if="tip" class="text-xs text-muted-foreground">{{ tip }}</div>
  </div>
</template>

<style scoped>
.object-upload__spin {
  animation: object-upload-spin 1s linear infinite;
}

@keyframes object-upload-spin {
  from {
    transform: rotate(0deg);
  }

  to {
    transform: rotate(360deg);
  }
}
</style>
