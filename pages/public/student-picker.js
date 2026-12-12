/**
 * 移动端「选择学生」触发条与底部抽屉联动，直接复用表单内的复选框容器以保持状态一致。
 */
export function bindStudentPicker(form, countEl) {
  const trigger = form?.querySelector('.mobile-student-trigger');
  const panel = form?.querySelector('.student-picker-panel');
  const card = panel?.parentElement;
  if (!trigger || !panel || !card) return;

  const triggerCount = trigger.querySelector('[data-picker-count]');
  const syncCount = () => {
    if (triggerCount && countEl) triggerCount.textContent = countEl.textContent;
  };
  syncCount();
  form.addEventListener('input', syncCount);
  form.addEventListener('change', syncCount);
  panel.addEventListener('input', () => queueMicrotask(syncCount));
  panel.addEventListener('change', () => queueMicrotask(syncCount));
  form.addEventListener('click', () => queueMicrotask(syncCount));

  trigger.onclick = () => {
    document.getElementById('student-picker-dialog')?.remove();
    const dialog = document.createElement('dialog');
    dialog.id = 'student-picker-dialog';
    dialog.className = 'student-picker-sheet';
    dialog.setAttribute('aria-label', '选择学生');
    dialog.innerHTML = `<div class="sheet"><div class="handle"></div><div class="sheet-head"><h2>选择学生</h2><button type="button" class="primary sheet-done">完成</button></div><div class="sheet-body"></div></div>`;
    const body = dialog.querySelector('.sheet-body');
    body.append(panel);
    form.append(dialog);

    const restore = () => {
      if (panel.parentElement !== card) card.append(panel);
      syncCount();
      dialog.remove();
    };
    dialog.addEventListener('close', restore, {once: true});
    dialog.querySelector('.sheet-done').onclick = () => dialog.close();
    dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
    dialog.showModal();
  };
}
