// Facts about a topic that the small local model keeps getting wrong; added to the requests that teach it.
const TOPIC_NOTES: Record<string, string> = {
  "LIB-VIZ-03":
    "Facts you must follow: a FigureCanvasTkAgg object has NO pack() or grid() method; place it with " +
    "canvas.get_tk_widget().pack() or canvas.get_tk_widget().grid(), after creating it as FigureCanvasTkAgg(figure, master=window). " +
    "Create the figure with matplotlib.figure.Figure (not pyplot). Never mix pack and grid inside one container.",
};

export function topicNote(topicId: string): string {
  return TOPIC_NOTES[topicId] ? ` ${TOPIC_NOTES[topicId]}` : "";
}
