// MSW-10. Local rigid model of fictional B. View from +Z (Top).
pose = "rest"; // [rest,wink,recover]
lift = 45; // [35:1:55]

assert(pose == "rest" || pose == "wink" || pose == "recover");
assert(is_num(lift) && lift >= 35 && lift <= 55);
$fn = 24;
teal = "#77d5c9";
ink = "#171208";
active = pose == "wink";
lean = active ? 16 : 0;
shoulder = active ? lift : -40;
reach = 44;

module stroke(a, b, radius) {
    hull() {
        translate(a) sphere(radius);
        translate(b) sphere(radius);
    }
}

module paper_star() {
    color("#ffe29b") linear_extrude(height=2, center=true)
        polygon([for (i=[0:9])
            let(r=i%2 == 0 ? 23 : 11, a=90+i*36) [r*cos(a), r*sin(a)]]);
}

module arm() {
    translate([50,0,0]) rotate([0,0,shoulder]) {
        color(teal) stroke([0,0,0], [reach,0,0], 8);
        // Undo both parent angles at the wrist, then offset the upright star.
        if (active) translate([reach,0,0]) rotate([0,0,-shoulder-lean])
            translate([0,16,0]) paper_star();
    }
}

module face() {
    color(teal) linear_extrude(height=32, center=true)
        offset(r=32) square(52, center=true);
    color(ink) translate([0,0,16]) {
        for (x=[-20,20])
            if (active && x > 0) {
                stroke([13,7,0], [20,12,0], 3);
                stroke([20,12,0], [27,7,0], 3);
            } else translate([x,9,0]) scale([6,9,3]) sphere(1);
        for (side=[-1,1]) stroke([0,-21,0], [side*15,-14,0], 3);
    }
}

rotate([0,0,lean]) {
    face();
    arm();
    mirror([1,0,0]) color(teal) translate([50,0,0])
        rotate([0,0,shoulder]) stroke([0,0,0], [reach,0,0], 8);
    for (side=[-1,1]) color(teal) {
        x = side*23;
        stroke([x,-50,0], [x,-71,0], 8);
        stroke([x,-71,0], [side*34,-71,0], 8);
    }
}
