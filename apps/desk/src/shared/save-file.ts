/** Отдать файл пользователю (скачивание из браузера): шаблон документа, заключение и т.п. */
export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  // Убираем не сразу: часть браузеров берёт имя файла уже после щелчка
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 10_000);
}
