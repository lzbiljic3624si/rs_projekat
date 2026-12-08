package rs.vezbe.geometrija;

import java.util.List;

/**
 * Primer sa PAKETOM i više fajlova.
 *
 * Fajl je u folderu rs/vezbe/geometrija, što odgovara paketu
 * rs.vezbe.geometrija. VimKod zato:
 *   - kompajlira sa  javac -sourcepath <folder paketi> ...   (nađe i Krug.java)
 *   - pokreće sa     java -cp <izlaz> rs.vezbe.geometrija.Main   (puno ime klase)
 */
public class Main {

    public static void main(String[] args) {
        List<Oblik> oblici = List.of(new Krug(1.0), new Krug(2.5));
        for (Oblik oblik : oblici) {
            System.out.printf("%s: površina = %.3f%n", oblik.naziv(), oblik.povrsina());
        }
    }
}
