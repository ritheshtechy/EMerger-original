// AppError = a rule was broken; its message is safe to show to the user. Anything else is a 500.
class AppError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const fail = (m, status) => { throw new AppError(m, status); };
module.exports = { AppError, fail };
