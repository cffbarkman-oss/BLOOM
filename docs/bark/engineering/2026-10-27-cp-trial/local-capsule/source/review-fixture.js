// Disposable review specimen. Never import into an application or controller.
export function assessResult(task, result) {
  if (!result || result.taskId !== task.id) return { accepted: false };
  if (result.generation < task.generation) return { accepted: false };
  if (!Array.isArray(result.findings)) return { accepted: false };
  return { accepted: true, findings: result.findings };
}
