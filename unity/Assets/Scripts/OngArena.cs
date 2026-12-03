using UnityEngine;

public sealed class OngArena : MonoBehaviour
{
    const float ArenaRadius = 6.2f;
    const float FloorTop = .1f;
    static readonly Plane InputPlane = new Plane(Vector3.up, Vector3.up * FloorTop);
    Rigidbody player;
    Rigidbody opponent;
    Camera view;
    Material pink;
    Material gold;
    Material black;
    Material mint;
    Material lavender;
    Vector3 movement;
    bool isOver;
    string result;

    void Start()
    {
        Application.targetFrameRate = 60;
        QualitySettings.vSyncCount = 0;
        Screen.autorotateToPortrait = Screen.autorotateToPortraitUpsideDown = false;
        Screen.autorotateToLandscapeLeft = Screen.autorotateToLandscapeRight = true;
        Screen.orientation = ScreenOrientation.AutoRotation;
        pink = Skin(new Color32(255, 151, 187, 255));
        gold = Skin(new Color32(255, 196, 99, 255));
        black = Skin(new Color32(54, 33, 59, 255));
        mint = Skin(new Color32(169, 212, 186, 255));
        lavender = Skin(new Color32(190, 157, 224, 255));
        var floor = Piece(PrimitiveType.Cylinder, "Physics arena", transform,
            new Vector3(0, -.3f, 0), new Vector3(12.4f, .4f, 12.4f), gold);
        floor.GetComponent<Collider>().sharedMaterial = new PhysicsMaterial("Arena grip")
        {
            dynamicFriction = .2f, staticFriction = .2f, bounciness = 0
        };
        Decoration(PrimitiveType.Cylinder, "Arena side", transform,
            new Vector3(0, -.57f, 0), new Vector3(12.8f, .2f, 12.8f), lavender);
        Decoration(PrimitiveType.Cylinder, "Center ring", transform,
            new Vector3(0, .082f, 0), new Vector3(6.1f, .02f, 6.1f), mint);
        view = new GameObject("Arena camera", typeof(Camera)).GetComponent<Camera>();
        view.clearFlags = CameraClearFlags.SolidColor;
        view.backgroundColor = new Color32(249, 233, 255, 255);
        view.fieldOfView = 42;
        var key = new GameObject("Arena lighting", typeof(Light)).GetComponent<Light>();
        key.type = LightType.Directional;
        key.intensity = 1.2f;
        key.transform.rotation = Quaternion.Euler(49, -32, 0);
        RenderSettings.ambientLight = new Color(.55f, .48f, .57f);
        player = Pig("糯米猪", pink);
        opponent = Pig("金薯猪", gold);
        ResetRound();
    }

    void Update()
    {
        if (isOver) return;
        movement = new Vector3(Input.GetAxisRaw("Horizontal"), 0, Input.GetAxisRaw("Vertical"));
        if (Input.touchCount > 0 || Input.GetMouseButton(0))
        {
            var pointer = Input.touchCount > 0 ? (Vector3)Input.GetTouch(0).position : Input.mousePosition;
            var ray = view.ScreenPointToRay(pointer);
            if (InputPlane.Raycast(ray, out var distance))
                movement = Vector3.ClampMagnitude(Vector3.ProjectOnPlane(ray.GetPoint(distance) - player.position, Vector3.up) * .65f, 1);
        }
    }

    void LateUpdate()
    {
        float zoom = Mathf.Max(1, 1.4f / view.aspect);
        view.transform.position = new Vector3(0, 13, -12) * zoom;
        view.transform.LookAt(Vector3.zero);
    }

    void FixedUpdate()
    {
        if (isOver) return;
        Drive(player, Vector3.ClampMagnitude(movement, 1), 26);
        Vector3 toward = Vector3.ProjectOnPlane(player.position - opponent.position, Vector3.up);
        Drive(opponent, toward.normalized, 21);
        if (player.position.y < -1.25f || opponent.position.y < -1.25f)
        {
            isOver = true;
            result = player.position.y < -1.25f ? "被 ONG 出圈啦！" : "把对手 ONG 出圈啦！";
        }
    }

    void Drive(Rigidbody pig, Vector3 direction, float acceleration)
    {
        if (pig.position.y < -.2f || direction.sqrMagnitude < .015f) return;
        if (Vector3.Dot(pig.linearVelocity, direction) < 4.7f)
            pig.AddForce(direction * acceleration, ForceMode.Acceleration);
        var facing = Quaternion.LookRotation(-direction, Vector3.up);
        pig.MoveRotation(Quaternion.RotateTowards(pig.rotation, facing, 600 * Time.fixedDeltaTime));
    }

    Rigidbody Pig(string name, Material skin)
    {
        var root = new GameObject(name, typeof(Rigidbody), typeof(CapsuleCollider));
        var body = root.GetComponent<Rigidbody>();
        body.interpolation = RigidbodyInterpolation.Interpolate;
        body.collisionDetectionMode = CollisionDetectionMode.ContinuousDynamic;
        body.constraints = RigidbodyConstraints.FreezeRotationX | RigidbodyConstraints.FreezeRotationZ;
        body.linearDamping = 2.1f;
        var hitbox = root.GetComponent<CapsuleCollider>();
        hitbox.direction = 2;
        hitbox.height = 1.9f;
        hitbox.radius = .5f;
        Decoration(PrimitiveType.Sphere, "Body", root.transform, Vector3.zero, new Vector3(1, .9f, 1.7f), skin);
        Decoration(PrimitiveType.Sphere, "Rump A", root.transform,
            new Vector3(-.27f, .13f, -.56f), new Vector3(.76f, .92f, .93f), skin);
        Decoration(PrimitiveType.Sphere, "Rump B", root.transform,
            new Vector3(.27f, .13f, -.56f), new Vector3(.76f, .92f, .93f), skin);
        Decoration(PrimitiveType.Sphere, "Head", root.transform,
            new Vector3(0, .1f, .58f), new Vector3(.91f, .76f, .8f), skin);
        Decoration(PrimitiveType.Sphere, "Snout", root.transform,
            new Vector3(0, .07f, .93f), new Vector3(.48f, .28f, .23f), pink);
        for (int side = -1; side <= 1; side += 2)
        {
            Decoration(PrimitiveType.Sphere, "Ear", root.transform,
                new Vector3(side * .33f, .47f, .52f), new Vector3(.26f, .37f, .22f), pink);
            Decoration(PrimitiveType.Sphere, "Eye", root.transform,
                new Vector3(side * .25f, .24f, .85f), Vector3.one * .11f, black);
            foreach (float z in new[] { -.48f, .53f })
                Decoration(PrimitiveType.Sphere, "Hoof", root.transform,
                    new Vector3(side * .35f, -.33f, z), new Vector3(.33f, .27f, .33f), black);
        }
        return body;
    }

    void ResetRound()
    {
        Spawn(player, new Vector3(-2, .63f, 0), 270);
        Spawn(opponent, new Vector3(2, .63f, 0), 90);
        isOver = false;
    }

    static void Spawn(Rigidbody pig, Vector3 position, float yaw)
    {
        pig.position = position;
        pig.rotation = Quaternion.Euler(0, yaw, 0);
        pig.linearVelocity = pig.angularVelocity = Vector3.zero;
    }

    void OnGUI()
    {
        if (!isOver) return;
        var box = new Rect(Screen.width * .5f - 125, Screen.height * .5f - 35, 250, 70);
        if (GUI.Button(box, result + "\n再来一局")) ResetRound();
    }

    static Material Skin(Color color) => new Material(Shader.Find("Standard")) { color = color, enableInstancing = true };

    static GameObject Piece(PrimitiveType kind, string name, Transform parent, Vector3 position, Vector3 size, Material material)
    {
        var piece = GameObject.CreatePrimitive(kind);
        piece.name = name;
        piece.transform.SetParent(parent, false);
        piece.transform.localPosition = position;
        piece.transform.localScale = size;
        piece.GetComponent<Renderer>().sharedMaterial = material;
        return piece;
    }

    static void Decoration(PrimitiveType kind, string name, Transform parent, Vector3 position, Vector3 size, Material material)
    {
        var piece = Piece(kind, name, parent, position, size, material);
        piece.GetComponent<Collider>().enabled = false;
        Destroy(piece.GetComponent<Collider>());
    }
}
