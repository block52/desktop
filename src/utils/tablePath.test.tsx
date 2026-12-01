// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { tablePath } from "./tablePath";

const ID = `0x${"ab".repeat(32)}`;

afterEach(cleanup);

describe("tablePath", () => {
    it("leaves a cash table id as it is", () => {
        expect(tablePath(ID)).toBe(`/table/${ID}`);
    });
    it("keeps a tournament table id, with its slash, in one path segment", () => {
        expect(tablePath(`${ID}/t1`)).toBe(`/table/${ID}%2Ft1`);
    });
});

describe("tablePath with the router", () => {
    it("matches /table/:id and hands the page the full tournament table id", () => {
        const Show = () => <span data-testid="id">{useParams<{ id: string }>().id}</span>;
        render(
            <MemoryRouter initialEntries={[tablePath(`${ID}/t1`)]}>
                <Routes>
                    <Route path="/table/:id" element={<Show />} />
                </Routes>
            </MemoryRouter>
        );
        expect(screen.getByTestId("id").textContent).toBe(`${ID}/t1`);
    });
});
