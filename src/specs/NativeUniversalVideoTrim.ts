import type { CodegenTypes, TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export type ProgressEvent = {
  id: string;
  progress: CodegenTypes.Double;
};

/**
 * TurboModule spec (codegen). Options / results are passed as plain objects;
 * see `UniversalVideoTrim.types.ts` for their shapes.
 */
export interface Spec extends TurboModule {
  trim(uri: string, options: CodegenTypes.UnsafeObject): Promise<CodegenTypes.UnsafeObject>;
  merge(items: Array<CodegenTypes.UnsafeObject>, options: CodegenTypes.UnsafeObject): Promise<CodegenTypes.UnsafeObject>;
  cancelTrim(id: string): Promise<boolean>;
  download(url: string, id: string): Promise<string>;
  getVideoInfo(uri: string): Promise<CodegenTypes.UnsafeObject>;
  isValidVideo(uri: string): Promise<boolean>;
  getThumbnails(
    uri: string,
    times: Array<CodegenTypes.Double>,
    width: CodegenTypes.Double,
    quality: CodegenTypes.Double
  ): Promise<Array<CodegenTypes.UnsafeObject>>;
  pickVideo(): Promise<CodegenTypes.UnsafeObject | null>;
  saveToGallery(uri: string, albumName: string | null): Promise<string | null>;
  share(uri: string, title: string | null): Promise<boolean>;
  listFiles(): Promise<Array<CodegenTypes.UnsafeObject>>;
  cleanFiles(): Promise<CodegenTypes.Double>;
  deleteFile(uri: string): Promise<boolean>;

  readonly onTrimProgress: CodegenTypes.EventEmitter<ProgressEvent>;
  readonly onDownloadProgress: CodegenTypes.EventEmitter<ProgressEvent>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('UniversalVideoTrim');
