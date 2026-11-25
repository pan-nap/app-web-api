import EmployeeModel from '#models/EmployeeModel';
import { verifyToken } from '#utils/jwt';
import { error } from '#utils/response';

export const authMiddleware = async (ctx, next) => {
  const token = ctx.headers.authorization?.replace('Bearer ', '');

  if (!token) {
    error(ctx, '未登录，请先登录');
    return;
  }

  const decoded = verifyToken(token);
  if (!decoded) {
    error(ctx, 'token无效或已过期');
    return;
  }

  const user = await EmployeeModel.findById(decoded.id);
  if (!user || Number(user.status) !== 1) {
    error(ctx, '账号不存在或已禁用');
    return;
  }

  ctx.state.user = {
    id: user.id,
    username: user.username,
    name: user.name,
    role: user.role,
    status: user.status
  };
  await next();
};