// MSW-12. Manual insert study for fictional B's paper star.
// Select one boundary at 24 fps. No animation clock or playback.
sample = 0; // [0:1:48]
assert(is_num(sample) && sample == floor(sample) && sample >= 0 && sample <= 48);

function ease(u) = u*u*u*(10 + u*(-15 + 6*u));
function fold(t) = t <= 0 || t >= 32 ? 0 :
                   t < 12 ? 60 * ease(t/12) :
                   t <= 20 ? 60 : 60 * ease((32-t)/12);

radius = 18;
hinge = radius*cos(36);
half_base = radius*sin(36);
gap = 0.3; // Separate rigid panels, with an implied paper crease.
height = 40 - hinge;

color("#ffe29b") translate([0,0,-1]) linear_extrude(height=1)
    polygon([for (i=[0:4]) [radius*sin(36+72*i), radius*cos(36+72*i)]]);

for (i=[0:4]) {
    angle = fold(sample - 4*i);
    echo(point=i, degrees=angle, tip_z=height*sin(angle));
    // Local +Y points out. Fold about local X before clocking the panel.
    color(i%2 == 0 ? "#f1b15b" : "#ffe29b")
        rotate([0,0,-72*i]) translate([0,hinge,0]) rotate([angle,0,0])
            translate([0,0,-1]) linear_extrude(height=1)
                polygon([[-half_base,gap], [half_base,gap], [0,height]]);
}
