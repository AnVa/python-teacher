// Static UI-chrome translations. Not the tutor's own replies (those come from the model in the target
// language, see lib/langchain/agent.ts) — just the fixed interface text (buttons, labels, statuses) shown
// on every page except the home page (the home page has no per-user language yet, since no profile is
// picked there). The floating "terminal"/"chat" toggle buttons on the lesson page are deliberately NOT
// translated (kept English in all languages) on purpose.
export type UiLanguage = "English" | "Spanish" | "Russian";

const STRINGS = {
  allTopicsButton: { English: "📋 All topics", Spanish: "📋 Todos los temas", Russian: "📋 Все темы" },
  next: { English: "Next", Spanish: "Siguiente", Russian: "Далее" },
  completeCheckFirst: {
    English: "Complete the check above first",
    Spanish: "Completa la verificación de arriba primero",
    Russian: "Сначала выполните проверку выше",
  },
  preparingRest: {
    English: "Preparing the rest of the lesson...",
    Spanish: "Preparando el resto de la lección...",
    Russian: "Готовим продолжение урока...",
  },
  preparingMaterial: {
    English: "The tutor is preparing the material...",
    Spanish: "El tutor está preparando el material...",
    Russian: "Учитель готовит материал...",
  },
  modelLoading: {
    English: "The tutor is waking up — this can take up to a minute...",
    Spanish: "El tutor se está despertando, puede tardar hasta un minuto...",
    Russian: "Учитель просыпается — это может занять до минуты...",
  },
  ollamaDown: {
    English: "Ollama is not responding — check that it is running.",
    Spanish: "Ollama no responde: comprueba que esté en ejecución.",
    Russian: "Ollama не отвечает — проверьте, что она запущена.",
  },
  chatDrawerTitle: { English: "Chat with the tutor", Spanish: "Chatea con el tutor", Russian: "Чат с учителем" },
  terminalDrawerTitle: {
    English: "Terminal: model and request activity",
    Spanish: "Terminal: actividad del modelo y solicitudes",
    Russian: "Терминал: активность модели и запросов",
  },
  allTopicsDrawerTitle: { English: "All topics", Spanish: "Todos los temas", Russian: "Все темы" },
  loading: { English: "Loading...", Spanish: "Cargando...", Russian: "Загрузка..." },
  close: { English: "✕ Close", Spanish: "✕ Cerrar", Russian: "✕ Закрыть" },
  check: { English: "Check", Spanish: "Comprobar", Russian: "Проверить" },
  selectAll: { English: "Select all that apply", Spanish: "Selecciona todas las que correspondan", Russian: "Выберите все подходящие" },
  outputLabel: { English: "Output:", Spanish: "Salida:", Russian: "Вывод:" },
  checking: { English: "Checking...", Spanish: "Comprobando...", Russian: "Проверяем..." },
  running: { English: "Running...", Spanish: "Ejecutando...", Russian: "Выполняем..." },
  suggestBroken: {
    English: "The suggested solution doesn't work, so it wasn't put in the editor. Try 'Suggest a solution' again.",
    Spanish: "La solución sugerida no funciona, así que no se pasó al editor. Prueba 'Sugerir una solución' de nuevo.",
    Russian: "Предложенный вариант не работает, поэтому в редактор он не попал. Нажмите «Предложить вариант» ещё раз.",
  },
  suggestUnsure: {
    English: "The tutor is not sure that this solution meets every requirement. Compare it with the task.",
    Spanish: "El tutor no está seguro de que esta solución cumpla todos los requisitos. Compárala con la tarea.",
    Russian: "Учитель не уверен, что этот вариант выполняет все требования. Сравните его с заданием.",
  },
  suggestSolution: { English: "💡 Suggest a solution", Spanish: "💡 Sugerir una solución", Russian: "💡 Предложить вариант" },
  tutorThinking: { English: "Generating a solution...", Spanish: "Generando una solución...", Russian: "Генерирую решение..." },
  tutorReviewing: {
    English: "The tutor is reviewing the solution...",
    Spanish: "El tutor está revisando la solución...",
    Russian: "Учитель проверяет решение...",
  },
  tutorFeedback: { English: "Tutor's feedback", Spanish: "Comentarios del tutor", Russian: "Отзыв учителя" },
  noFeedback: {
    English: "No feedback received — you can continue and ask in chat.",
    Spanish: "No se recibieron comentarios — puedes continuar y preguntar en el chat.",
    Russian: "Отзыв не получен — можно продолжить и уточнить в чате.",
  },
  fixErrorFirst: {
    English: "The code didn't run successfully — fix the error above and check again before the tutor reviews it.",
    Spanish: "El código no se ejecutó correctamente — corrige el error de arriba y vuelve a comprobar antes de que el tutor lo revise.",
    Russian: "Код не выполнился без ошибок — исправь ошибку выше и проверь снова, прежде чем учитель посмотрит решение.",
  },
  askFollowUp: {
    English: "Ask a follow-up question about the current topic or your code — the tutor can see what's on your screen right now.",
    Spanish: "Haz una pregunta de seguimiento sobre el tema actual o tu código — el tutor puede ver lo que hay en tu pantalla ahora mismo.",
    Russian: "Задай уточняющий вопрос по текущей теме или коду — учитель видит, что сейчас у тебя на экране.",
  },
  send: { English: "Send", Spanish: "Enviar", Russian: "Отправить" },
  windowHint: {
    English: "The program's window opens on the computer that runs the app. Close it, or press Stop, to finish.",
    Spanish: "La ventana del programa se abre en el ordenador donde funciona la aplicación. Ciérrala o pulsa Detener para terminar.",
    Russian: "Окно программы открывается на компьютере, где запущено приложение. Чтобы завершить, закрой окно или нажми «Стоп».",
  },
  stopButton: { English: "■ Stop", Spanish: "■ Detener", Russian: "■ Стоп" },
  runButton: { English: "▶ Run", Spanish: "▶ Ejecutar", Russian: "▶ Выполнить" },
  resetOriginal: {
    English: "↺ Reset to original code",
    Spanish: "↺ Restablecer código original",
    Russian: "↺ Вернуть исходный код",
  },
  outputPlaceholder: {
    English: "Program output will appear here.",
    Spanish: "La salida del programa aparecerá aquí.",
    Russian: "Здесь появится вывод программы.",
  },
  inputPlaceholder: {
    English: "The program may ask for input — type your answer here and press Enter",
    Spanish: "El programa puede pedir datos — escribe tu respuesta aquí y presiona Enter",
    Russian: "Программа может запросить ввод — впишите ответ сюда и нажмите Enter",
  },
  correct: { English: "Correct!", Spanish: "¡Correcto!", Russian: "Верно!" },
  incorrect: { English: "Incorrect.", Spanish: "Incorrecto.", Russian: "Неверно." },
  result: { English: "Result", Spanish: "Resultado", Russian: "Результат" },
  outOf: { English: "out of", Spanish: "de", Russian: "из" },
  starterCodePlaceholder: {
    English: "# Write your code here\n",
    Spanish: "# Escribe tu código aquí\n",
    Russian: "# Напиши свой код здесь\n",
  },
  notStarted: { English: "not started", Spanish: "no iniciado", Russian: "не начато" },
  inProgress: { English: "in progress", Spanish: "en progreso", Russian: "в процессе" },
  completedStatus: { English: "completed", Spanish: "completado", Russian: "завершено" },
  needsReview: { English: "needs review", Spanish: "necesita repaso", Russian: "требует повторения" },
  experimentsButton: {
    English: "🧪 Experiments",
    Spanish: "🧪 Experimentos",
    Russian: "🧪 Эксперименты",
  },
  experimentsTitle: {
    English: "Experiments",
    Spanish: "Experimentos",
    Russian: "Эксперименты",
  },
  newExperiment: {
    English: "New experiment",
    Spanish: "Nuevo experimento",
    Russian: "Новый эксперимент",
  },
  experimentNamePlaceholder: {
    English: "Name, for example: calculator",
    Spanish: "Nombre, por ejemplo: calculadora",
    Russian: "Имя, например: калькулятор",
  },
  create: {
    English: "Create",
    Spanish: "Crear",
    Russian: "Создать",
  },
  pastExperiments: {
    English: "Past experiments",
    Spanish: "Experimentos anteriores",
    Russian: "Прошлые эксперименты",
  },
  noExperiments: {
    English: "None yet.",
    Spanish: "Todavía no hay ninguno.",
    Russian: "Пока нет ни одного.",
  },
  deleteAction: {
    English: "Delete",
    Spanish: "Eliminar",
    Russian: "Удалить",
  },
  renameAction: {
    English: "Rename",
    Spanish: "Renombrar",
    Russian: "Переименовать",
  },
  minimize: {
    English: "Minimize",
    Spanish: "Minimizar",
    Russian: "Свернуть",
  },
  closeWindow: {
    English: "Close",
    Spanish: "Cerrar",
    Russian: "Закрыть",
  },
  confirmDelete: {
    English: "Delete it for good?",
    Spanish: "¿Eliminar definitivamente?",
    Russian: "Удалить навсегда?",
  },
  newFile: {
    English: "New file",
    Spanish: "Nuevo archivo",
    Russian: "Новый файл",
  },
  newFolder: {
    English: "New folder",
    Spanish: "Nueva carpeta",
    Russian: "Новая папка",
  },
  filesTitle: {
    English: "Files",
    Spanish: "Archivos",
    Russian: "Файлы",
  },
  resizeConsole: {
    English: "Height of the program output",
    Spanish: "Altura de la salida del programa",
    Russian: "Высота области вывода программы",
  },
  resizeFiles: {
    English: "Width of the files",
    Spanish: "Ancho de los archivos",
    Russian: "Ширина списка файлов",
  },
  resizeChat: {
    English: "Width of the chat",
    Spanish: "Ancho del chat",
    Russian: "Ширина чата",
  },
  togglePane: {
    English: "Show or hide",
    Spanish: "Mostrar u ocultar",
    Russian: "Показать или скрыть",
  },
  chatTitle: {
    English: "Chat",
    Spanish: "Chat",
    Russian: "Чат",
  },
  explainError: {
    English: "Explain the error",
    Spanish: "Explicar el error",
    Russian: "Объяснить ошибку",
  },
  fixError: {
    English: "Fix the error",
    Spanish: "Corregir el error",
    Russian: "Исправить ошибку",
  },
  explainErrorMessage: {
    English: "Explain the error of the last run: what it means and where it comes from. Do not change the code.",
    Spanish: "Explica el error de la última ejecución: qué significa y de dónde viene. No cambies el código.",
    Russian: "Объясни ошибку последнего запуска: что она значит и откуда взялась. Код не меняй.",
  },
  fixErrorMessage: {
    English: "The last run ended with an error. Fix it.",
    Spanish: "La última ejecución terminó con un error. Corrígelo.",
    Russian: "Последний запуск закончился ошибкой. Исправь её.",
  },
  openFileHint: {
    English: "Choose a file on the left or create a new one.",
    Spanish: "Elige un archivo a la izquierda o crea uno nuevo.",
    Russian: "Выбери файл слева или создай новый.",
  },
  savedState: {
    English: "Saved",
    Spanish: "Guardado",
    Russian: "Сохранено",
  },
  savingState: {
    English: "Saving...",
    Spanish: "Guardando...",
    Russian: "Сохраняется...",
  },
  saveFailedState: {
    English: "Not saved",
    Spanish: "No guardado",
    Russian: "Не сохранено",
  },
  experimentChatHint: {
    English:
      'Ask about your program, or ask for a change: "there is an error in the code, fix it", "write a function that...". Changes go straight into the files; each one can be undone.',
    Spanish:
      "Pregunta sobre tu programa o pide un cambio: «hay un error en el código, corrígelo», «escribe una función que...». Los cambios van directos a los archivos; cada uno se puede deshacer.",
    Russian:
      "Спроси о своей программе или попроси её изменить: «в коде есть ошибка, исправь её», «создай функцию для...». Правки сразу попадают в файлы, каждую можно отменить.",
  },
  changeWriting: {
    English: "writing...",
    Spanish: "escribiendo...",
    Russian: "пишется...",
  },
  changeApplied: {
    English: "changed",
    Spanish: "cambiado",
    Russian: "изменён",
  },
  changeCreated: {
    English: "created",
    Spanish: "creado",
    Russian: "создан",
  },
  changeNone: {
    English: "no difference",
    Spanish: "sin diferencias",
    Russian: "без отличий",
  },
  changeConflict: {
    English: "not applied: you edited this file meanwhile",
    Spanish: "no aplicado: editaste este archivo mientras tanto",
    Russian: "не применено: ты менял этот файл в это время",
  },
  changeCutOff: {
    English: "not applied: the answer was cut off",
    Spanish: "no aplicado: la respuesta quedó incompleta",
    Russian: "не применено: ответ оборвался",
  },
  changeFailed: {
    English: "could not be saved",
    Spanish: "no se pudo guardar",
    Russian: "не удалось сохранить",
  },
  changeUndone: {
    English: "undone",
    Spanish: "deshecho",
    Russian: "отменено",
  },
  undoAction: {
    English: "Undo",
    Spanish: "Deshacer",
    Russian: "Отменить",
  },
  applyAction: {
    English: "Apply",
    Spanish: "Aplicar",
    Russian: "Применить",
  },
  confirmUndo: {
    English: "The file has changed since then. Bring back the old version anyway?",
    Spanish: "El archivo ha cambiado desde entonces. ¿Restaurar la versión anterior de todos modos?",
    Russian: "С тех пор файл изменился. Всё равно вернуть старую версию?",
  },
  experimentExists: {
    English: "An experiment with this name already exists.",
    Spanish: "Ya existe un experimento con este nombre.",
    Russian: "Такой эксперимент уже существует.",
  },
  fileExists: {
    English: "This name is already taken.",
    Spanish: "Este nombre ya está en uso.",
    Russian: "Такое имя уже занято.",
  },
  invalidName: {
    English: "Use letters, digits, spaces and - _ . (up to 60 characters).",
    Spanish: "Usa letras, números, espacios y - _ . (hasta 60 caracteres).",
    Russian: "Можно использовать буквы, цифры, пробелы и - _ . (до 60 символов).",
  },
  fileNotFound: {
    English: "It is not there any more.",
    Spanish: "Ya no existe.",
    Russian: "Этого больше нет.",
  },
  fileNotText: {
    English: "This is not a text file.",
    Spanish: "No es un archivo de texto.",
    Russian: "Это не текстовый файл.",
  },
  fileTooLarge: {
    English: "The file is too large for this editor.",
    Spanish: "El archivo es demasiado grande para este editor.",
    Russian: "Файл слишком большой для этого редактора.",
  },
  operationFailed: {
    English: "It did not work. Try again.",
    Spanish: "No funcionó. Inténtalo de nuevo.",
    Russian: "Не получилось. Попробуй ещё раз.",
  },
} as const;

// Keys are checked at compile time: a typo in t("...") is a type error, not a missing label at runtime.
export type UiStringKey = keyof typeof STRINGS;

// Any language other than Spanish/Russian (or a missing one) falls back to English.
export function t(key: UiStringKey, language: string): string {
  const entry = STRINGS[key];
  const lang: UiLanguage = language === "Spanish" || language === "Russian" ? language : "English";
  return entry[lang] ?? entry.English;
}
