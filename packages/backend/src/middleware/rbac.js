import { error } from '#utils/response';

export const requireRole = (...allowed) => async (ctx, next) => {
  const user = ctx.state.user;
  if (!user) {
    error(ctx, '未登录，请先登录');
    return;
  }

  if (user.role !== 'admin' && !allowed.includes(user.role)) {
    error(ctx, '权限不足，无法执行该操作');
    return;
  }

  await next();
};