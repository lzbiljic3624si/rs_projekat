package rs.vezbe.geometrija;

/** Krug zadat poluprečnikom — "record" (Java 16+) automatski pravi konstruktor i getter. */
public record Krug(double poluprecnik) implements Oblik {

    @Override
    public double povrsina() {
        return Math.PI * poluprecnik * poluprecnik;
    }

    @Override
    public String naziv() {
        return "Krug r=" + poluprecnik;
    }
}
