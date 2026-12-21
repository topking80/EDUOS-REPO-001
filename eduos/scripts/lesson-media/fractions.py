"""Original silent teaching clip. Render with Manim Community, not ManimGL."""
from manim import (
    DOWN, RIGHT, UP, WHITE, Create, FadeIn, FadeOut, Line, Rectangle,
    Scene, Text, VGroup,
)

INK = "#16312E"
TEAL = "#21665B"
PAPER = "#FCFAF2"


class EquivalentFractions(Scene):
    def construct(self):
        self.camera.background_color = PAPER
        title = Text("One half is two fourths", color=INK, font_size=54).to_edge(UP, buff=0.65)
        intro = Text("Start with two equal-length bars.", color=INK, font_size=35)
        intro.move_to(UP * 2.05)
        self.play(FadeIn(title), FadeIn(intro))

        def bar(parts, shaded, y, label):
            pieces = VGroup(*[
                Rectangle(width=8 / parts, height=0.68, color=INK,
                          fill_color=TEAL if i < shaded else WHITE, fill_opacity=1,
                          stroke_width=2).move_to(RIGHT * (-4 + (i + 0.5) * 8 / parts) + UP * y)
                for i in range(parts)
            ])
            caption = Text(label, color=INK, font_size=36).next_to(pieces, RIGHT, buff=0.42)
            return pieces, caption

        halves, half = bar(2, 1, 0.85, "1 of 2")
        quarters, quarter = bar(4, 2, -0.65, "2 of 4")
        self.play(FadeIn(halves), FadeIn(half))
        self.wait(1.2)
        self.play(FadeIn(quarters), FadeIn(quarter))
        self.wait(1.2)
        guide = Line(UP * 0.48, DOWN * 0.28, color=INK, stroke_width=4)
        final = Text("The shaded ends line up.", color=INK, font_size=39).move_to(DOWN * 2.1)
        self.play(Create(guide), FadeIn(final))
        self.wait(2)
        takeaway = Text("More pieces. Same share of the whole.", color=INK, font_size=37)
        takeaway.move_to(final)
        self.play(FadeOut(final), FadeIn(takeaway))
        self.wait(2.5)
