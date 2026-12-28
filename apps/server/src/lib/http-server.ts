export interface ClosableServer {
  close(callback: (error?: Error) => void): unknown;
}

/**
 * 停止接收新连接并等待在途请求结束后再 resolve。
 * 用于优雅关闭时避免在请求仍使用数据库/Redis 时提前关闭连接池。
 */
export function closeServer(server: ClosableServer): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => {
      resolve();
    });
  });
}
