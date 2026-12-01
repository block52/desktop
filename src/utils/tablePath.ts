/** The route for a table. A tournament table's id has a slash in it (`<tournament id>/t1`), so the id is one encoded path segment. */
export function tablePath(id: string): string {
    return `/table/${encodeURIComponent(id)}`;
}
